"""Read-only view of the app's tables, for the Database page. No endpoint here writes anything."""

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import LargeBinary, Table, func, select
from sqlalchemy.orm import Session

from app.db import Base, get_db

router = APIRouter(prefix="/database", tags=["database"])


def _table(name: str) -> Table:
    # Only the app's own tables, looked up by name: user input never reaches SQL text.
    table = Base.metadata.tables.get(name)
    if table is None:
        raise HTTPException(404, "Unknown table")
    return table


@router.get("/tables")
def list_tables(db: Session = Depends(get_db)):
    return [
        {
            "name": name,
            "columns": [c.name for c in table.columns],
            "row_count": db.execute(select(func.count()).select_from(table)).scalar_one(),
        }
        for name, table in sorted(Base.metadata.tables.items())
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
    cols = [func.length(c).label(c.name) if c.name in binary else c for c in table.columns]
    rows = db.execute(select(*cols).order_by(*order).limit(limit).offset(offset)).mappings().all()
    return {
        "name": name,
        "columns": [c.name for c in table.columns],
        "total": db.execute(select(func.count()).select_from(table)).scalar_one(),
        "rows": [
            {k: (f"(file, {v:,} bytes)" if k in binary and v is not None else v) for k, v in r.items()} for r in rows
        ],
    }
