# User accounts and private workspaces: implementation plan

**Goal:** accounts (register, login, logout) and per-user data isolation enforced by the backend.
**Spec:** `docs/superpowers/specs/2026-12-22-user-accounts-design.md`
**Stack:** FastAPI + SQLAlchemy (SQLite local, Supabase Postgres live), Next.js 16 / React 19.

## Global constraints
- No new dependencies (scrypt via `hashlib`, tokens via `secrets`).
- New columns nullable, added by `NEW_COLUMNS` in `app/main.py`; no data deleted.
- Another user's object -> 404 (same as missing). Admin-only route for a non-admin -> 403.
- Admin = the account with `users.is_owner` (set by `python -m app.make_owner`; see the spec's revision).

## Review focus
1. Chat with no knowledge bases selected must search only the caller's (never every user's).
2. `knowledge_base_ids` in a chat body naming someone else's KB -> 404, not silent search.
3. Upload into someone else's KB id -> 404.
4. A stranger registering before the owner gets no legacy rows.
5. Expired or logged-out token -> 401 on every private route.

### Task 1: accounts (backend)
- Models: `User(id, email unique, name, password_hash, created_at)`, `AuthSession(id, user_id FK cascade,
  token_hash unique, created_at, expires_at)`, `LoginFailure(id, email index, created_at)`;
  `KnowledgeBase.user_id`, `Conversation.user_id` (nullable FK users, indexed).
- `app/auth.py`: `hash_password(pw) -> str`, `verify_password(pw, stored) -> bool`, `password_problem(pw) -> str|None`,
  `current_user` dependency (Bearer token -> User, 401 otherwise), `require_admin`, `is_admin(user)`,
  `owner_id(db) -> str|None`, `claim_legacy(db, user)`.
- `app/api/auth.py`: `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`.
- Tests (`tests/test_auth.py`): register/login/me/logout; weak password 422; duplicate email 409 with a
  generic message; wrong password 401 generic; 11th failure 429; expired token 401; owner claims legacy rows;
  stranger doesn't.

### Task 2: ownership on every route
- knowledge: create sets `user_id`; list/get/delete scoped.
- documents: `get_document(db, user, id)` joins KB ownership; upload checks KB; list scoped.
- chat: conversation must be the caller's; every requested KB must be the caller's (else 404); empty list ->
  caller's KB ids; `retrieve(..., [])` returns no hits.
- conversations, stats: scoped by `user_id`.
- system settings + reindex-all, database, whatsapp router: `require_admin`. WhatsApp chats get the owner's id;
  saved KB ids are limited to the owner's (or unclaimed) KBs.
- Existing tests keep working through an authenticated owner `client` fixture.

### Task 3: isolation tests (`tests/test_isolation.py`)
Two users; B tries every route with A's ids (KB read/delete/upload-into, document read/chunks/file/reindex/
delete, conversation read/delete/continue, chat with A's KB ids) -> 404, and A's data is unchanged; lists and
stats show only own rows; empty-selection chat never cites A's document; non-admin gets 403 on admin routes.

### Task 4: frontend
- `lib/api.ts`: token in `cortexai-session` cookie; `api.register/login/logout/me`.
- `proxy.ts`: no cookie on a private path -> redirect `/login?next=...`; signed in on /login or /register -> /dashboard.
- Login page (email + password), new Register page, sidebar: admin-only items hidden, user name + Sign out.
- Admin-only pages show a short "owner only" notice for others.

### Task 5: verify
pytest, tsc, eslint, production build, browser test with two accounts, then report and ask before merging.
