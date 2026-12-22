import json

import httpx
import pytest

from app.config import settings
from app.services import llm


@pytest.fixture
def gemini(monkeypatch):
    """Route the Gemini client through a fake server; yields the list of requests it received."""
    seen = []
    responses = []

    def handler(request: httpx.Request):
        seen.append(request)
        return responses.pop(0)(request) if responses else httpx.Response(500)

    monkeypatch.setattr(settings, "llm_provider", "gemini")
    monkeypatch.setattr(settings, "gemini_api_key", "test-key")
    monkeypatch.setattr(llm, "_http", httpx.Client(base_url="https://g.test/v1beta", transport=httpx.MockTransport(handler)))
    monkeypatch.setattr(llm.time, "sleep", lambda s: None)
    return seen, responses


def embed_ok(request):
    n = len(json.loads(request.content)["requests"])
    return httpx.Response(200, json={"embeddings": [{"values": [0.1, 0.2]} for _ in range(n)]})


def test_embeddings_are_batched_and_rate_limits_are_retried(gemini):
    seen, responses = gemini
    rate_limited = httpx.Response(429, json={"error": {"code": 429, "details": [{"retryDelay": "3s"}]}})
    responses.extend([embed_ok, lambda r: rate_limited, embed_ok])

    vectors = llm.embed_documents([f"chunk {i}" for i in range(llm.EMBED_BATCH + 5)], "gemini-embedding-001")

    assert len(vectors) == llm.EMBED_BATCH + 5
    assert len(seen) == 3  # batch 1, batch 2 rate-limited, batch 2 retried
    first = json.loads(seen[0].content)["requests"][0]
    assert first["taskType"] == "RETRIEVAL_DOCUMENT" and first["outputDimensionality"] == 768
    assert seen[0].headers["x-goog-api-key"] == "test-key"
    assert seen[0].url.path.endswith("/models/gemini-embedding-001:batchEmbedContents")


def test_query_embedding_uses_query_task(gemini):
    seen, responses = gemini
    responses.append(embed_ok)
    assert llm.embed_query("refunds?", "gemini-embedding-001") == [0.1, 0.2]
    assert json.loads(seen[0].content)["requests"][0]["taskType"] == "RETRIEVAL_QUERY"


def test_chat_streams_text_and_maps_roles(gemini):
    seen, responses = gemini
    sse = (
        'data: {"candidates":[{"content":{"parts":[{"text":"Refunds take "}]}}]}\n\n'
        'data: {"candidates":[{"content":{"parts":[{"text":"30 days [1]."}]},"finishReason":"STOP"}]}\n\n'
    )
    responses.append(lambda r: httpx.Response(200, text=sse))
    messages = [
        {"role": "system", "content": "Be grounded."},
        {"role": "user", "content": "hi"},
        {"role": "assistant", "content": "hello"},
        {"role": "user", "content": "refunds?"},
    ]

    assert "".join(llm.chat_stream(messages, "gemini-flash-latest")) == "Refunds take 30 days [1]."
    body = json.loads(seen[0].content)
    assert body["systemInstruction"]["parts"][0]["text"] == "Be grounded."
    assert [c["role"] for c in body["contents"]] == ["user", "model", "user"]
    assert seen[0].url.params["alt"] == "sse"


def test_blocked_answer_is_an_error_not_silence(gemini):
    _, responses = gemini
    responses.append(lambda r: httpx.Response(200, text='data: {"promptFeedback":{"blockReason":"SAFETY"}}\n\n'))
    with pytest.raises(llm.GeminiError, match="SAFETY"):
        list(llm.chat_stream([{"role": "user", "content": "x"}], "gemini-flash-latest"))


def test_bad_key_gives_a_clear_message(gemini):
    _, responses = gemini
    responses.append(lambda r: httpx.Response(400, json={"error": {"message": "API key not valid. Please pass a valid API key."}}))
    with pytest.raises(llm.GeminiError) as err:
        llm.list_models()
    assert "rejected the API key" in llm.friendly_error(err.value)


def test_missing_key_is_reported_before_any_request(gemini, monkeypatch):
    seen, _ = gemini
    monkeypatch.setattr(settings, "gemini_api_key", "")
    with pytest.raises(llm.GeminiError, match="GEMINI_API_KEY is not set"):
        llm.embed_query("x", "gemini-embedding-001")
    assert seen == []


def test_chat_retries_when_gemini_is_overloaded(gemini):
    seen, responses = gemini
    overloaded = httpx.Response(503, json={"error": {"message": "This model is currently experiencing high demand."}})
    ok = 'data: {"candidates":[{"content":{"parts":[{"text":"Answer [1]."}]}}]}\n\n'
    responses.extend([lambda r: overloaded, lambda r: httpx.Response(200, text=ok)])
    assert "".join(llm.chat_stream([{"role": "user", "content": "x"}], "gemini-flash-latest")) == "Answer [1]."
    assert len(seen) == 2


def test_persistent_overload_gives_a_clear_message(gemini):
    _, responses = gemini
    responses.extend([lambda r: httpx.Response(503, json={"error": {"message": "high demand"}})] * llm.CHAT_ATTEMPTS)
    with pytest.raises(llm.GeminiError, match="overloaded"):
        list(llm.chat_stream([{"role": "user", "content": "x"}], "gemini-flash-latest"))


def test_a_waiting_user_is_not_held_up_by_rate_limit_waits(gemini):
    seen, responses = gemini
    responses.append(lambda r: httpx.Response(429, json={"error": {"details": [{"retryDelay": "40s"}]}}))
    with pytest.raises(llm.GeminiError, match="rate limit"):
        llm.embed_query("x", "gemini-embedding-001")
    assert len(seen) == 1


def sse(*parts, finish="STOP"):
    return lambda r: httpx.Response(200, text=f'data: {json.dumps({"candidates": [{"content": {"parts": list(parts)}, "finishReason": finish}]})}\n\n')


TOOLS = [{"name": "document_details", "description": "Facts.",
          "parameters": {"type": "object", "properties": {"document": {"type": "string"}}, "required": ["document"]}}]


def test_tool_calls_round_trip_to_gemini(gemini):
    seen, responses = gemini
    call = {"functionCall": {"name": "document_details", "args": {"document": "rota.docx"}}, "thoughtSignature": "sig-1"}
    responses.extend([sse(call), sse({"text": "It has 4 rows."})])
    ran = []

    def run_tool(name, args):
        ran.append((name, args))
        return {"tables": 1, "table_rows_including_headers": 4}

    out = list(llm.agent_stream([{"role": "system", "content": "S"}, {"role": "user", "content": "rows?"}], TOOLS, run_tool, "m"))

    assert out == [llm.TOOL_ROUND, "It has 4 rows."] and ran == [("document_details", {"document": "rota.docx"})]
    first, second = (json.loads(r.content) for r in seen)
    assert first["tools"][0]["functionDeclarations"][0]["parameters"]["properties"]["document"]["type"] == "STRING"
    assert "toolConfig" not in first
    model_turn, tool_turn = second["contents"][-2:]
    assert model_turn == {"role": "model", "parts": [call]}  # signature kept, as thinking models require
    assert tool_turn["parts"][0]["functionResponse"] == {"name": "document_details", "response": {"tables": 1, "table_rows_including_headers": 4}}


def test_the_model_must_answer_after_the_last_lookup_round(gemini):
    seen, responses = gemini
    call = {"functionCall": {"name": "document_details", "args": {"document": "x"}}}
    responses.extend([sse(call)] * llm.MAX_TOOL_ROUNDS + [sse({"text": "Done."})])

    out = list(llm.agent_stream([{"role": "user", "content": "q"}], TOOLS, lambda n, a: {"ok": True}, "m"))

    assert out[-1] == "Done." and out.count(llm.TOOL_ROUND) == llm.MAX_TOOL_ROUNDS
    assert json.loads(seen[-1].content)["toolConfig"] == {"functionCallingConfig": {"mode": "NONE"}}


def test_no_answer_after_lookups_is_an_error(gemini):
    _, responses = gemini
    responses.extend([sse({"functionCall": {"name": "document_details", "args": {}}}), sse(finish="MAX_TOKENS")])
    with pytest.raises(llm.GeminiError, match="MAX_TOKENS"):
        list(llm.agent_stream([{"role": "user", "content": "q"}], TOOLS, lambda n, a: {}, "m"))


def test_an_answer_cut_short_says_so(gemini):
    _, responses = gemini
    responses.append(sse({"text": "Leave is 14 days and sick"}, finish="MAX_TOKENS"))
    out = "".join(x for x in llm.agent_stream([{"role": "user", "content": "q"}], TOOLS, lambda n, a: {}, "m") if isinstance(x, str))
    assert out.startswith("Leave is 14 days and sick") and "stopped before finishing this answer: MAX_TOKENS" in out
