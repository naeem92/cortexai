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
