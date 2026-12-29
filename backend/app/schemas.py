from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class KnowledgeBaseIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2000)


class KnowledgeBaseOut(ORM):
    id: str
    name: str
    description: str
    created_at: datetime
    document_count: int = 0
    indexed_count: int = 0
    last_updated: Optional[datetime] = None


class DocumentOut(ORM):
    id: str
    knowledge_base_id: str
    filename: str
    file_type: str
    file_size: int
    status: str
    error: Optional[str]
    page_count: int
    chunk_count: int
    created_at: datetime
    updated_at: datetime


class ChunkOut(ORM):
    id: str
    chunk_index: int
    page_number: Optional[int]
    content: str


class ChatIn(BaseModel):
    question: str = Field(min_length=1, max_length=4000)
    conversation_id: Optional[str] = None
    knowledge_base_ids: List[str] = Field(default_factory=list)  # empty = all knowledge bases


class SourceOut(ORM):
    rank: int
    document_id: Optional[str]
    chunk_id: Optional[str]
    filename: str
    page_number: Optional[int]
    content: str
    relevance_score: float


class MessageOut(ORM):
    id: str
    role: str
    content: str
    created_at: datetime
    kind: Optional[str] = None
    status: Optional[str] = None  # WhatsApp messages: sent | delivered | read | failed
    sources: List[SourceOut] = []


class ConversationOut(ORM):
    id: str
    title: str
    knowledge_base_ids: List[str]
    created_at: datetime
    updated_at: datetime


class ConversationDetail(ConversationOut):
    messages: List[MessageOut]


class RuntimeSettings(BaseModel):
    chat_model: str = Field(min_length=1, max_length=200)
    embed_model: str = Field(min_length=1, max_length=200)
    top_k: int = Field(ge=1, le=20)
    max_distance: float = Field(gt=0, le=2)


class WhatsAppConfigIn(BaseModel):
    """Any subset of the agent's settings."""

    enabled: Optional[bool] = None
    agent_name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    welcome_message: Optional[str] = Field(default=None, min_length=1, max_length=1000)
    knowledge_base_ids: Optional[List[str]] = None
    handover_keywords: Optional[str] = Field(default=None, max_length=300)
    handover_message: Optional[str] = Field(default=None, min_length=1, max_length=1000)
    handover_on_not_found: Optional[bool] = None


class WaConversationOut(ORM):
    id: str
    channel: str  # wa_agent: a chat with your WhatsApp agent
    wa_id: str
    contact_name: Optional[str]
    status: str
    updated_at: datetime
    last_message: str = ""
    last_role: str = ""


class WaConversationDetail(WaConversationOut):
    messages: List[MessageOut]


class WaReplyIn(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


class WaStatusIn(BaseModel):
    status: str = Field(pattern="^(ai|needs_human|human)$")


class WaTestTurn(BaseModel):
    role: str = Field(pattern="^(user|assistant)$")
    content: str = Field(max_length=8000)


class WaTestIn(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    history: List[WaTestTurn] = Field(default_factory=list, max_length=20)
    last_kind: Optional[str] = None


class RegisterIn(BaseModel):
    name: str = Field(max_length=120)
    email: str = Field(max_length=255)
    password: str = Field(max_length=200)


class LoginIn(BaseModel):
    email: str = Field(max_length=255)
    password: str = Field(max_length=200)


class ProfileIn(BaseModel):
    name: str = Field(max_length=120)
    email: str = Field(max_length=255)
    current_password: str = Field(default="", max_length=200)  # needed only to change the email


class ForgotIn(BaseModel):
    email: str = Field(max_length=255)


class ResetIn(BaseModel):
    token: str = Field(max_length=200)
    password: str = Field(max_length=200)


class PasswordIn(BaseModel):
    current_password: str = Field(max_length=200)
    new_password: str = Field(max_length=200)
