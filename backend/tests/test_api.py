import json
import secrets
from datetime import timedelta

from app.config import settings
from app.runtime import Runtime
from app.services import llm, vectorstore
from app.services.generation import NOT_FOUND

POLICY = (
    "# Refund policy\n\nCustomers may request refunds within thirty days of purchase. "
    "Refunds are returned to the original payment method.\n\n"
    "# Shipping\n\nShipping takes between three and five business days across Europe."
)


def make_kb(client, name="Support"):
    return client.post("/api/v1/knowledge-bases", json={"name": name}).json()["id"]


def upload(client, kb_id, name="policy.txt", content=POLICY.encode()):
    return client.post("/api/v1/documents", data={"knowledge_base_id": kb_id}, files={"file": (name, content)})


def ask(client, question, kb_ids=(), conversation_id=None):
    res = client.post(
        "/api/v1/chat",
        json={"question": question, "knowledge_base_ids": list(kb_ids), "conversation_id": conversation_id},
    )
    assert res.status_code == 200
    events = [json.loads(line) for line in res.text.splitlines() if line]
    return {e["type"]: e for e in events}, "".join(e["content"] for e in events if e["type"] == "token")


def embed_model():
    return Runtime().embed_model


def test_upload_index_ask_and_cite(client, llm_calls):
    kb = make_kb(client)
    res = upload(client, kb)
    assert res.status_code == 201
    doc = client.get(f"/api/v1/documents/{res.json()['id']}").json()
    assert doc["status"] == "indexed" and doc["chunk_count"] >= 1

    events, answer = ask(client, "How many days do customers have to request refunds?", [kb])
    assert answer == "The refund window is 30 days [1]."
    sources = events["sources"]["sources"]
    assert sources[0]["filename"] == "policy.txt" and "thirty days" in sources[0]["content"]
    # the retrieved text reaches the model wrapped as untrusted source content
    assert '<source id="1" file="policy.txt">' in llm_calls[0][-1]["content"]

    conv = client.get(f"/api/v1/conversations/{events['conversation']['conversation_id']}").json()
    assert [m["role"] for m in conv["messages"]] == ["user", "assistant"]
    assert conv["messages"][1]["sources"][0]["rank"] == 1

    # follow-up in the same conversation sends earlier turns as history
    ask(client, "And how are refunds returned?", [kb], conv["id"])
    assert [m["role"] for m in llm_calls[1][1:3]] == ["user", "assistant"]


def test_unrelated_question_abstains_without_calling_llm(client, llm_calls):
    kb = make_kb(client)
    upload(client, kb)
    events, answer = ask(client, "Which football club won yesterday?", [kb])
    assert answer == NOT_FOUND
    assert events["sources"]["sources"] == []
    assert llm_calls == []


def test_knowledge_base_filter_isolates_results(client):
    kb_a, kb_b = make_kb(client, "A"), make_kb(client, "B")
    upload(client, kb_a)
    _, answer = ask(client, "How many days do customers have to request refunds?", [kb_b])
    assert answer == NOT_FOUND


def test_reindex_replaces_chunks_and_delete_removes_everything(client):
    kb = make_kb(client)
    doc_id = upload(client, kb).json()["id"]
    n = client.get(f"/api/v1/documents/{doc_id}").json()["chunk_count"]
    before = vectorstore.count(None, embed_model())
    assert client.post(f"/api/v1/documents/{doc_id}/reindex").status_code == 200
    assert vectorstore.count(None, embed_model()) == before  # replaced, not duplicated
    assert len(client.get(f"/api/v1/documents/{doc_id}/chunks").json()) == n

    original = client.get(f"/api/v1/documents/{doc_id}/file")
    assert original.content == POLICY.encode() and original.headers["content-type"].startswith("text/plain")
    assert client.delete(f"/api/v1/documents/{doc_id}").status_code == 204
    assert vectorstore.count(None, embed_model()) == before - n
    assert client.get(f"/api/v1/documents/{doc_id}").status_code == 404


def test_rejects_bad_uploads(client, monkeypatch):
    kb = make_kb(client)
    assert upload(client, kb, "run.exe", b"MZ").status_code == 415
    assert upload(client, kb, "fake.pdf", b"not a pdf").status_code == 415
    assert upload(client, kb, "empty.txt", b"").status_code == 400
    assert upload(client, "missing-kb").status_code == 404
    monkeypatch.setattr(settings, "max_upload_mb", 0)
    assert upload(client, kb).status_code == 413
    assert not {d["filename"] for d in client.get(f"/api/v1/documents?knowledge_base_id={kb}").json()}


def test_path_in_filename_is_ignored(client):
    kb = make_kb(client)
    doc = upload(client, kb, "../../etc/passwd.txt").json()
    assert doc["filename"] == "passwd.txt"


def test_ollama_down_marks_document_failed_and_retry_recovers(client, monkeypatch):
    kb = make_kb(client)
    good = llm.embed_documents

    def down(texts, model):
        raise ConnectionError("Failed to connect to Ollama")

    monkeypatch.setattr(llm, "embed_documents", down)
    doc = upload(client, kb).json()
    failed = client.get(f"/api/v1/documents/{doc['id']}").json()
    assert failed["status"] == "failed" and "Ollama" in failed["error"]

    monkeypatch.setattr(llm, "embed_documents", good)
    client.post(f"/api/v1/documents/{doc['id']}/reindex")
    assert client.get(f"/api/v1/documents/{doc['id']}").json()["status"] == "indexed"


def test_deleting_knowledge_base_removes_its_documents(client):
    kb = make_kb(client)
    doc = upload(client, kb).json()
    assert client.delete(f"/api/v1/knowledge-bases/{kb}").status_code == 204
    assert client.get(f"/api/v1/documents/{doc['id']}").status_code == 404


def test_health_stats_and_settings(client):
    health = client.get("/api/v1/health").json()
    assert health["runtime"]["reachable"] and health["embed_model_ready"] and health["chat_model_ready"]
    assert client.get("/api/v1/stats").status_code == 200
    s = client.get("/api/v1/settings").json()
    updated = client.put("/api/v1/settings", json={**s, "top_k": 4}).json()
    assert updated["top_k"] == 4
    assert client.put("/api/v1/settings", json={**s, "top_k": 0}).status_code == 422
    client.put("/api/v1/settings", json=s)


def test_database_view_is_read_only_and_paginated(client):
    kb = make_kb(client)
    upload(client, kb)
    tables = {t["name"]: t for t in client.get("/api/v1/database/tables").json()}
    assert {"documents", "document_chunks", "messages", "settings"} <= set(tables)
    assert tables["documents"]["row_count"] >= 1 and "filename" in tables["documents"]["columns"]

    page = client.get("/api/v1/database/tables/documents", params={"limit": 1}).json()
    assert page["total"] == tables["documents"]["row_count"] and len(page["rows"]) == 1
    assert page["rows"][0]["filename"] == "policy.txt"  # newest first
    # the stored file is shown by size, never sent as bytes (a PDF's bytes can't be encoded as JSON)
    assert page["rows"][0]["file_data"] == f"(file, {len(POLICY.encode()):,} bytes)"

    assert client.get("/api/v1/database/tables/sqlite_master").status_code == 404
    assert client.get("/api/v1/database/tables/documents;drop table documents").status_code == 404
    assert client.get("/api/v1/database/tables/documents", params={"limit": 1000}).status_code == 422
    for method in ("post", "put", "patch", "delete"):
        assert getattr(client, method)("/api/v1/database/tables/documents").status_code == 405


def test_password_is_required_when_set(client, monkeypatch):
    password = secrets.token_urlsafe(16)  # made up per run, so no password-like literal sits in the repo
    monkeypatch.setattr(settings, "app_password", password)
    assert client.get("/api/v1/health").status_code == 401
    assert client.get("/api/v1/health", headers={"Authorization": "Bearer wrong"}).status_code == 401
    assert client.get("/api/v1/health", headers={"Authorization": f"Bearer {password}"}).status_code == 200


def test_vercel_refuses_to_run_without_a_password(client, monkeypatch):
    monkeypatch.setattr(settings, "vercel", True)
    assert client.get("/api/v1/health").status_code == 503


def test_vercel_indexes_before_replying_and_stuck_jobs_can_be_retried(client, monkeypatch):
    from app.db import SessionLocal
    from app.models import DocStatus, Document, _now

    monkeypatch.setattr(settings, "vercel", True)
    password = secrets.token_urlsafe(16)
    monkeypatch.setattr(settings, "app_password", password)
    auth = {"Authorization": f"Bearer {password}"}
    kb = client.post("/api/v1/knowledge-bases", json={"name": "KB"}, headers=auth).json()["id"]
    doc = client.post(
        "/api/v1/documents", data={"knowledge_base_id": kb}, files={"file": ("p.txt", POLICY.encode())}, headers=auth
    ).json()
    assert doc["status"] == "indexed"  # no background work on serverless

    with SessionLocal() as db:
        db.get(Document, doc["id"]).status = DocStatus.PROCESSING
        db.commit()
    assert client.post(f"/api/v1/documents/{doc['id']}/reindex", headers=auth).status_code == 409
    with SessionLocal() as db:  # a job killed by the function time limit never finishes
        db.query(Document).filter_by(id=doc["id"]).update({"updated_at": _now() - timedelta(minutes=11)})
        db.commit()
    assert client.post(f"/api/v1/documents/{doc['id']}/reindex", headers=auth).json()["status"] == "indexed"


def test_deleting_a_document_mid_indexing_does_not_crash_the_job(client, monkeypatch):
    from app.services import ingestion

    doc_id = upload(client, make_kb(client)).json()["id"]

    def delete_then_fail(*_args, **_kwargs):
        assert client.delete(f"/api/v1/documents/{doc_id}").status_code == 204
        raise RuntimeError("embedding failed")

    monkeypatch.setattr(llm, "embed_documents", delete_then_fail)
    ingestion.index_document(doc_id)  # must return quietly, not raise on the missing row
    assert client.get(f"/api/v1/documents/{doc_id}").status_code == 404
