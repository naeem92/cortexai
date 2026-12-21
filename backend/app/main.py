import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import inspect, text

from app.api import chat, database, documents, knowledge, system
from app.auth import require_password
from app.config import settings
from app.db import Base, SessionLocal, engine
from app.models import DocStatus, Document
from app.services import vectorstore

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if not settings.is_postgres:
        settings.data_dir.mkdir(parents=True, exist_ok=True)
    # shortcut: create_all instead of Alembic migrations; add Alembic before the schema changes with real data.
    Base.metadata.create_all(engine)
    with engine.begin() as conn:
        if settings.is_postgres:
            vectorstore.setup_postgres(conn)
            # Supabase serves the public schema over its Data API; RLS with no policies closes that door.
            # This app connects as the tables' owner, which RLS does not restrict.
            for table in [*Base.metadata.tables, "chunk_vectors"]:
                conn.execute(text(f'ALTER TABLE "{table}" ENABLE ROW LEVEL SECURITY'))
        elif "file_data" not in {c["name"] for c in inspect(conn).get_columns("documents")}:
            conn.execute(text("ALTER TABLE documents ADD COLUMN file_data BLOB"))  # databases made before it
    if settings.vercel:
        yield  # instances start and stop all the time; a job "processing" elsewhere may still be running
        return
    with SessionLocal() as db:  # jobs interrupted by a restart never finish; let the user retry them
        db.query(Document).filter(Document.status.in_([DocStatus.PENDING, DocStatus.PROCESSING])).update(
            {"status": DocStatus.FAILED, "error": "Indexing was interrupted by a restart. Click retry."},
            synchronize_session=False,
        )
        db.commit()
    yield


public_docs = not settings.vercel  # no API explorer on the internet
app = FastAPI(
    title="CortexAI",
    version="0.1.0",
    lifespan=lifespan,
    docs_url="/docs" if public_docs else None,
    redoc_url=None,
    openapi_url="/openapi.json" if public_docs else None,
)
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=settings.cors_origin_regex,
    allow_methods=["*"],
    allow_headers=["*"],
)
for module in (system, knowledge, documents, chat, database):
    app.include_router(module.router, prefix="/api/v1", dependencies=[Depends(require_password)])
