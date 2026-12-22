import json
import logging
from typing import List

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.api.access import get_conversation, own_conversations, own_knowledge_base_ids
from app.auth import current_user
from app.db import SessionLocal, get_db
from app.models import Conversation, Message, MessageSource, User, _id, _now
from app.runtime import get_runtime
from app.schemas import ChatIn, ConversationDetail, ConversationOut
from app.services import assistant, llm

router = APIRouter(tags=["chat"])
log = logging.getLogger("cortexai.chat")

HISTORY_TURNS = 6  # earlier messages sent to the model so follow-up questions make sense


def _event(**data) -> str:
    return json.dumps(data, default=str) + "\n"


@router.post("/chat")
def chat(body: ChatIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Streams newline-delimited JSON events: conversation, sources, token*, done | error."""
    question = body.question.strip()
    if not question:
        raise HTTPException(422, "Question is empty")
    mine = own_knowledge_base_ids(db, user)
    if any(kb_id not in mine for kb_id in body.knowledge_base_ids):
        raise HTTPException(404, "Knowledge base not found")
    if body.conversation_id:
        conv = get_conversation(db, user, body.conversation_id)
    else:
        conv = Conversation(id=_id(), user_id=user.id, title=question[:80])
        db.add(conv)
    conv.knowledge_base_ids = body.knowledge_base_ids
    history = assistant.history(conv.messages, HISTORY_TURNS)
    db.add(Message(conversation_id=conv.id, role="user", content=question))
    db.commit()
    conv_id, kb_ids = conv.id, body.knowledge_base_ids or mine  # nothing picked = all of the user's own
    scope = "only the knowledge bases picked for this chat" if body.knowledge_base_ids and set(body.knowledge_base_ids) != set(mine) else "all of the user's knowledge bases"

    def stream():
        # The request's session closes before streaming starts, so the stream uses its own.
        sdb = SessionLocal()
        msg_id, answer, hits, finished = _id(), [], [], False
        try:
            yield _event(type="conversation", conversation_id=conv_id)
            rt = get_runtime(sdb)
            for kind, value in assistant.answer(sdb, question, kb_ids, history, rt, scope):
                if kind == "sources":
                    hits = value
                    yield _event(
                        type="sources",
                        sources=[
                            {"rank": i, "document_id": h.document_id, "chunk_id": h.chunk_id, "filename": h.filename,
                             "page_number": h.page_number, "content": h.content, "relevance_score": h.score}
                            for i, h in enumerate(hits, start=1)
                        ],
                    )
                else:
                    answer.append(value)
                    yield _event(type="token", content=value)
            finished = True
        except Exception as exc:  # noqa: BLE001 - reported to the client as an error event
            log.warning("chat failed: %s", type(exc).__name__)
            yield _event(type="error", message=llm.friendly_error(exc))
        finally:
            conv_row = sdb.get(Conversation, conv_id)  # None if deleted mid-stream
            if answer and conv_row is not None:  # keep partial answers too (e.g. the user stopped generation)
                msg = Message(id=msg_id, conversation_id=conv_id, role="assistant", content="".join(answer))
                msg.sources = [
                    MessageSource(rank=i, document_id=h.document_id, chunk_id=h.chunk_id, filename=h.filename,
                                  page_number=h.page_number, content=h.content, relevance_score=h.score)
                    for i, h in enumerate(hits, start=1)
                ]
                sdb.add(msg)
                conv_row.updated_at = _now()
                sdb.commit()
            sdb.close()
        if finished:
            yield _event(type="done", message_id=msg_id)

    return StreamingResponse(stream(), media_type="application/x-ndjson")


@router.get("/conversations", response_model=List[ConversationOut])
def list_conversations(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return own_conversations(db, user).filter(Conversation.channel == "web").order_by(Conversation.updated_at.desc()).all()


@router.get("/conversations/{conversation_id}", response_model=ConversationDetail)
def read_conversation(conversation_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return get_conversation(db, user, conversation_id)


@router.delete("/conversations/{conversation_id}", status_code=204)
def delete_conversation(conversation_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    db.delete(get_conversation(db, user, conversation_id))
    db.commit()
