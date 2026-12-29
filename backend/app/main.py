import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import inspect, text

from app.api import admin_users, auth, chat, database, documents, knowledge, my_whatsapp, system, whatsapp
from app.auth import current_user, require_admin
from app.config import settings
from app.db import Base, SessionLocal, engine
from app.models import DocStatus, Document
from app.services import vectorstore

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


# Columns added after the first release: create_all only creates missing tables, not missing columns.
NEW_COLUMNS = {
    "users": {"is_owner": "BOOLEAN NOT NULL DEFAULT FALSE", "last_login_at": "TIMESTAMP WITH TIME ZONE"},
    "knowledge_bases": {"user_id": "VARCHAR(32) REFERENCES users(id) ON DELETE CASCADE"},
    "conversations": {
        "user_id": "VARCHAR(32) REFERENCES users(id) ON DELETE CASCADE",
        "channel": "VARCHAR(16) NOT NULL DEFAULT 'web'",
        "wa_id": "VARCHAR(64)",
        "contact_name": "VARCHAR(255)",
        "status": "VARCHAR(16) NOT NULL DEFAULT 'ai'",
    },
    "documents": {"table_count": "INTEGER", "table_rows": "INTEGER"},
    "messages": {"kind": "VARCHAR(20)", "wa_message_id": "VARCHAR(128)", "response_ms": "INTEGER", "status": "VARCHAR(16)"},
}


def _add_new_columns(conn) -> None:
    for table, columns in NEW_COLUMNS.items():
        have = {c["name"] for c in inspect(conn).get_columns(table)}
        for name, ddl in columns.items():
            if name in have:
                continue
            conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}"))
            if name == "wa_message_id":  # what create_all's unique=True gives a new database
                conn.execute(text("CREATE UNIQUE INDEX ix_messages_wa_message_id ON messages (wa_message_id)"))
            if name == "wa_id":
                conn.execute(text("CREATE INDEX ix_conversations_wa_id ON conversations (wa_id)"))
            if name == "user_id":
                conn.execute(text(f"CREATE INDEX ix_{table}_user_id ON {table} (user_id)"))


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
        _add_new_columns(conn)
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
    title="DocsBrain",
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
app.include_router(auth.router, prefix="/api/v1")  # register and login are open; logout and me check the session
# Signed in for everything else; each route also scopes its queries to that user (see app/api/*).
for module in (system, knowledge, documents, chat, my_whatsapp):
    app.include_router(module.router, prefix="/api/v1", dependencies=[Depends(current_user)])
app.include_router(system.admin, prefix="/api/v1", dependencies=[Depends(require_admin)])
for module in (database, whatsapp, admin_users):  # the whole database, the one WhatsApp agent, every account: the owner's
    app.include_router(module.router, prefix="/api/v1", dependencies=[Depends(require_admin)])
app.include_router(whatsapp.public, prefix="/api/v1")  # the scheduled poll: checked by its own secret, not a session
