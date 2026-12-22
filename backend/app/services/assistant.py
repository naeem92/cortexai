"""Answers a question about the user's documents: Gemini decides what to look up, the tools return real data."""

import logging
import re
from typing import Iterator, List, Optional, Tuple

from sqlalchemy.orm import Session

from app.runtime import Runtime
from app.services import doc_facts, llm
from app.services.generation import SYSTEM_PROMPT, source_block
from app.services.ingestion import read_original
from app.services.retrieval import Hit, retrieve

log = logging.getLogger("cortexai.assistant")

_DOC = {"type": "string", "description": "The document's exact file name, as in THE USER'S DOCUMENTS."}
TOOLS = [
    {
        "name": "search_documents",
        "description": "Find the passages most relevant to a query in the user's documents. Use for specific facts.",
        "parameters": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "A standalone search query, with references to earlier messages resolved."},
                "document": {**_DOC, "description": "Optional: search only this document (exact file name)."},
            },
            "required": ["query"],
        },
    },
    {
        "name": "read_document",
        "description": "Read a document's passages in order, for a summary, an overview, or what a page or page range says.",
        "parameters": {
            "type": "object",
            "properties": {
                "document": _DOC,
                "from_page": {"type": "integer", "description": "Optional first page (PDFs only)."},
                "to_page": {"type": "integer", "description": "Optional last page (PDFs only)."},
            },
            "required": ["document"],
        },
    },
    {
        "name": "document_details",
        "description": "Facts about one document counted from the file: tables and table rows, pages, size, status, errors.",
        "parameters": {"type": "object", "properties": {"document": _DOC}, "required": ["document"]},
    },
]


def history(messages, turns: int) -> List[dict]:
    """The last `turns` messages for the model. Answers carry "cited": the files they cited, so follow-ups like
    "this document" resolve; answer() moves that into the instructions (in the answer text the model copies it)."""
    out = []
    for m in messages[-turns:]:
        content = m.content
        sources = list(getattr(m, "sources", None) or [])
        cited = {int(n) for n in re.findall(r"\[(\d+)\]", content)}
        files = []
        for s in sorted(sources, key=lambda s: s.rank):
            if s.rank in cited and s.filename not in files:
                files.append(s.filename)
        out.append({"role": m.role, "content": content, **({"cited": files} if m.role == "assistant" and files else {})})
    return out


def answer(
    db: Session, question: str, kb_ids: List[str], past: List[dict], rt: Runtime, scope: str, style: str = ""
) -> Iterator[Tuple[str, object]]:
    """Yields ("sources", [Hit, ...]) after each lookup and ("token", text) as the answer streams.

    kb_ids: knowledge bases the caller has already checked the user owns; every tool stays inside them.
    Source n in the latest "sources" list is the [n] the answer cites."""
    docs = doc_facts.library(db, kb_ids)
    hits: List[Hit] = []

    def number(found: List[Hit]) -> str:
        blocks = []
        for h in found:
            known = next((i for i, old in enumerate(hits, start=1) if old.chunk_id == h.chunk_id), None)
            if known is None:
                hits.append(h)
                known = len(hits)
            blocks.append(source_block(known, h))
        return "\n\n".join(blocks)

    def pick(name: Optional[str]):
        return doc_facts.find_document(docs, name or "")

    def run_tool(name: str, args: dict) -> dict:
        try:
            if name == "search_documents":
                doc, problem = pick(args["document"]) if args.get("document") else (None, None)
                if problem:
                    return {"error": problem}
                found = retrieve(db, str(args.get("query") or question), kb_ids, rt, doc.id if doc else None)
                return {"passages": number(found)} if found else {"passages": "", "note": "No passages matched this query."}
            if name in ("read_document", "document_details"):
                doc, problem = pick(args.get("document"))
                if problem:
                    return {"error": problem}
                if name == "document_details":
                    return doc_facts.details(db, doc, read_original)
                found, note = doc_facts.read_passages(db, doc, _int(args.get("from_page")), _int(args.get("to_page")))
                if not found:
                    return {"passages": "", "note": f'"{doc.filename}" has no readable passages there (status: {doc.status}).'}
                return {"passages": number(found), **({"note": note} if note else {})}
            return {"error": f"Unknown tool {name}"}
        except Exception as exc:  # noqa: BLE001 - the model is told the lookup failed instead of the answer failing
            log.warning("tool %s failed: %s", name, type(exc).__name__)
            return {"error": "This lookup failed: " + llm.friendly_error(exc)}

    cited = [", ".join(f'"{f}"' for f in m["cited"]) for m in past if m.get("cited")]
    recent = f"\n\nFiles the most recent answer cited: {cited[-1]}" if cited else ""
    system = SYSTEM_PROMPT + style + "\n\n" + doc_facts.describe_library(db, docs, kb_ids, scope) + recent
    turns = [{"role": m["role"], "content": m["content"]} for m in past]
    messages = [{"role": "system", "content": system}, *turns, {"role": "user", "content": question}]
    for item in llm.agent_stream(messages, TOOLS, run_tool, rt.chat_model):
        if item is llm.TOOL_ROUND:
            yield "sources", list(hits)
        else:
            yield "token", item


def _int(value) -> Optional[int]:
    try:
        return int(value) if value not in (None, "") else None
    except (TypeError, ValueError):
        return None
