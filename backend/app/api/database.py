"""Read-only view of the app's SQLite tables, for the Database page. No endpoint here writes anything."""

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import Table, func, select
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
    rows = db.execute(select(table).order_by(*order).limit(limit).offset(offset)).mappings().all()
    return {
        "name": name,
        "columns": [c.name for c in table.columns],
        "total": db.execute(select(func.count()).select_from(table)).scalar_one(),
        "rows": [dict(r) for r in rows],
    }
