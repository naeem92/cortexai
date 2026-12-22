"""Vector storage. Local (SQLite): ChromaDB on disk, one collection per embedding model.
Deployed (Postgres): pgvector in the same database, tagged with the embedding model.
Either way, switching models never mixes vector spaces."""

import re
from functools import lru_cache
from typing import List, Optional

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.config import settings

DIMENSIONS = 768  # gemini-embedding-001 is asked for 768; nomic-embed-text gives 768

PG_SETUP = [
    "CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions",
    f"""CREATE TABLE IF NOT EXISTS chunk_vectors (
        chunk_id varchar(32) PRIMARY KEY REFERENCES document_chunks(id) ON DELETE CASCADE,
        document_id varchar(32) NOT NULL,
        knowledge_base_id varchar(32) NOT NULL,
        embed_model text NOT NULL,
        embedding extensions.vector({DIMENSIONS}) NOT NULL)""",
    "CREATE INDEX IF NOT EXISTS chunk_vectors_document ON chunk_vectors (document_id)",
    "CREATE INDEX IF NOT EXISTS chunk_vectors_hnsw ON chunk_vectors "
    "USING hnsw (embedding extensions.vector_cosine_ops)",
]


def setup_postgres(conn) -> None:
    for sql in PG_SETUP:
        conn.execute(text(sql))


def _vec(embedding: List[float]) -> str:
    return "[" + ",".join(map(str, embedding)) + "]"


@lru_cache
def _client():
    import chromadb  # local only; too large for a serverless bundle

    settings.chroma_dir.mkdir(parents=True, exist_ok=True)
    return chromadb.PersistentClient(
        path=str(settings.chroma_dir), settings=chromadb.Settings(anonymized_telemetry=False)
    )


def collection(embed_model: str):
    name = "chunks_" + re.sub(r"[^a-zA-Z0-9]+", "_", embed_model).strip("_")
    return _client().get_or_create_collection(
        name=name,
        configuration={"hnsw": {"space": "cosine"}},
        metadata={"embed_model": embed_model},
    )


def add(db: Session, embed_model: str, ids: List[str], embeddings: List[List[float]], metadatas: List[dict]) -> None:
    if not ids:
        return
    if not settings.is_postgres:
        collection(embed_model).add(ids=ids, embeddings=embeddings, metadatas=metadatas)
        return
    db.flush()  # the chunk rows the vectors reference must exist first
    db.execute(
        text(
            "INSERT INTO chunk_vectors (chunk_id, document_id, knowledge_base_id, embed_model, embedding) "
            "VALUES (:id, :doc, :kb, :model, CAST(:emb AS extensions.vector))"
        ),
        [
            {"id": i, "doc": m["document_id"], "kb": m["knowledge_base_id"], "model": embed_model, "emb": _vec(e)}
            for i, e, m in zip(ids, embeddings, metadatas)
        ],
    )


def delete_document(db: Session, document_id: str) -> None:
    if settings.is_postgres:
        db.execute(text("DELETE FROM chunk_vectors WHERE document_id = :d"), {"d": document_id})
        return
    for col in _client().list_collections():
        col.delete(where={"document_id": document_id})


def count(db: Session, embed_model: str) -> int:
    if settings.is_postgres:
        return db.execute(text("SELECT count(*) FROM chunk_vectors WHERE embed_model = :m"), {"m": embed_model}).scalar()
    return collection(embed_model).count()


def search(db: Session, embed_model: str, embedding: List[float], k: int, knowledge_base_ids: List[str], document_id: Optional[str] = None):
    """Return [(chunk_id, cosine distance)] nearest first, only from these knowledge bases (none -> nothing),
    and only from one document when document_id is given."""
    if not knowledge_base_ids:
        return []
    if settings.is_postgres:
        rows = db.execute(
            text(
                "SELECT chunk_id, embedding OPERATOR(extensions.<=>) CAST(:q AS extensions.vector) AS dist "
                "FROM chunk_vectors WHERE embed_model = :m AND knowledge_base_id = ANY(:kbs) "
                + ("AND document_id = :d " if document_id else "")
                + "ORDER BY dist LIMIT :k"
            ),
            {"q": _vec(embedding), "m": embed_model, "kbs": list(knowledge_base_ids), "k": k, "d": document_id},
        )
        return [(r.chunk_id, float(r.dist)) for r in rows]
    col = collection(embed_model)
    if not col.count():
        return []
    where = {"knowledge_base_id": {"$in": list(knowledge_base_ids)}}
    if document_id:
        where = {"$and": [where, {"document_id": document_id}]}
    res = col.query(query_embeddings=[embedding], n_results=k, where=where, include=["distances"])
    return list(zip(res["ids"][0], res["distances"][0]))
