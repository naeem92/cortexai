"""Make an account the workspace owner (admin): python -m app.make_owner you@example.com

The owner gets the WhatsApp agent, AI settings, re-index all and the Database page, plus every knowledge base and
chat made before accounts existed. Only someone with database access can run this; sign-up can't grant it.
Uses DATABASE_URL like the app (backend/.env, or the environment)."""

import sys

from app.auth import make_owner
from app.db import SessionLocal


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    with SessionLocal() as db:
        try:
            claimed = make_owner(db, sys.argv[1])
        except LookupError as exc:
            print(exc)
            return 1
    print(f"Done: that account is now the owner. Took over {claimed['knowledge_bases']} knowledge base(s) "
          f"and {claimed['conversations']} chat(s) from before accounts.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
