"""Read-only view of the app's tables, for the Database page. No endpoint here writes anything."""

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import LargeBinary, Table, func, select
from sqlalchemy.orm import Session

from app.db import Base, get_db

router = APIRouter(prefix="/database", tags=["database"])


# Sign-in secrets never leave the server, not even to the owner: session and failed-login tables are left out,
# and so is the password hash column.
HIDDEN_TABLES = {"auth_sessions", "login_failures"}
HIDDEN_COLUMNS = {"password_hash"}


def _visible_tables():
    return sorted((name, t) for name, t in Base.metadata.tables.items() if name not in HIDDEN_TABLES)


def _columns(table: Table):
    return [c for c in table.columns if c.name not in HIDDEN_COLUMNS]


def _table(name: str) -> Table:
    # Only the app's own tables, looked up by name: user input never reaches SQL text.
    table = dict(_visible_tables()).get(name)
    if table is None:
        raise HTTPException(404, "Unknown table")
    return table


@router.get("/tables")
def list_tables(db: Session = Depends(get_db)):
    return [
        {
            "name": name,
            "columns": [c.name for c in _columns(table)],
            "row_count": db.execute(select(func.count()).select_from(table)).scalar_one(),
        }
        for name, table in _visible_tables()
    ]


@router.get("/tables/{name}")
def read_table(
    name: str,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
):
    table = _table(name)
    newest_first = [c.desc() for c in table.columns if c.name in ("created_at", "updated_at")][:1]
    order = newest_first or list(table.primary_key.columns)
    # Stored files are shown by size only: their bytes can't go in JSON and would make each page megabytes.
    binary = {c.name for c in table.columns if isinstance(c.type, LargeBinary)}
    cols = [func.length(c).label(c.name) if c.name in binary else c for c in _columns(table)]
    rows = db.execute(select(*cols).order_by(*order).limit(limit).offset(offset)).mappings().all()
    return {
        "name": name,
        "columns": [c.name for c in _columns(table)],
        "total": db.execute(select(func.count()).select_from(table)).scalar_one(),
        "rows": [
            {k: (f"(file, {v:,} bytes)" if k in binary and v is not None else v) for k, v in r.items()} for r in rows
        ],
    }
