"""ChromaDB persistence. One collection per embedding model, so switching models never mixes vector spaces."""

import re
from functools import lru_cache
from typing import List, Optional

import chromadb

from app.config import settings


@lru_cache
def _client():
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


def add(embed_model: str, ids: List[str], embeddings: List[List[float]], metadatas: List[dict]) -> None:
    if ids:
        collection(embed_model).add(ids=ids, embeddings=embeddings, metadatas=metadatas)


def delete_document(document_id: str) -> None:
    for col in _client().list_collections():
        col.delete(where={"document_id": document_id})


def count(embed_model: str) -> int:
    return collection(embed_model).count()


def search(embed_model: str, embedding: List[float], k: int, knowledge_base_ids: Optional[List[str]]):
    """Return [(chunk_id, distance)] nearest first."""
    col = collection(embed_model)
    if not col.count():
        return []
    where = {"knowledge_base_id": {"$in": knowledge_base_ids}} if knowledge_base_ids else None
    res = col.query(query_embeddings=[embedding], n_results=k, where=where, include=["distances"])
    return list(zip(res["ids"][0], res["distances"][0]))
