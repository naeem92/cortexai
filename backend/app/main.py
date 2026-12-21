import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import chat, database, documents, knowledge, system
from app.config import settings
from app.db import Base, SessionLocal, engine
from app.models import DocStatus, Document

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    settings.upload_dir.mkdir(parents=True, exist_ok=True)
    # shortcut: create_all instead of Alembic migrations; add Alembic before the schema changes with real data.
    Base.metadata.create_all(engine)
    with SessionLocal() as db:  # jobs interrupted by a restart never finish; let the user retry them
        db.query(Document).filter(Document.status.in_([DocStatus.PENDING, DocStatus.PROCESSING])).update(
            {"status": DocStatus.FAILED, "error": "Indexing was interrupted by a restart. Click retry."},
            synchronize_session=False,
        )
        db.commit()
    yield


app = FastAPI(title="CortexAI", version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=settings.cors_origin_regex,
    allow_methods=["*"],
    allow_headers=["*"],
)
for module in (system, knowledge, documents, chat, database):
    app.include_router(module.router, prefix="/api/v1")
