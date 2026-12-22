# User accounts and private workspaces: design

Date: 2026-12-22. Approved in conversation: open sign-up.

## Intent
Replace the single shared `APP_PASSWORD` with real accounts so other people can use CortexAI with their own
documents, while the owner's company files stay private. Each user sees only their own knowledge bases,
documents, indexing status, chats, AI answers and dashboard numbers. The backend enforces it on every request.

## Goals
- Register (name, email, password, confirm), log in, log out. Sessions survive reloads (30 days).
- Passwords: 8+ characters with a letter and a number; stored with PBKDF2-SHA256, 600,000 iterations
  (Python standard library; scrypt is missing from LibreSSL builds such as macOS's Python).
- Every private page redirects signed-out visitors to Log in, then back.
- Ownership: `knowledge_bases.user_id` and `conversations.user_id`. Documents, chunks, vectors, files and
  citations belong through their knowledge base or conversation.
- Another user's item answers exactly like a missing one (404), whatever ID is put in a URL or body.
- Chat searches only the caller's knowledge bases; an empty selection means "all of mine", never "all".
- Existing data is kept. Rows without an owner go to the owner account when `python -m app.make_owner <email>`
  runs; until then nobody sees them.
- The owner (`users.is_owner`, set only by that command, which needs database access) is the admin: WhatsApp agent, AI model and search settings, Re-index all,
  Database page. Others don't see those pages, and the backend answers 403.
- The WhatsApp agent answers from the owner's knowledge bases (and unclaimed legacy ones); its chats belong
  to the owner.

## Non-goals
Email verification, password reset by email, teams or shared workspaces, per-user AI settings, per-user
WhatsApp agents.

## Anti-goals
- A stranger who registers first must never receive the existing company data.
- No secret or API key in frontend code; no session token in URLs.

## Constraints
- Reuse the FastAPI backend and its database (SQLite locally, Supabase Postgres live). No new dependencies.
- Supabase: RLS stays enabled on every table with no policies, so Supabase's public Data API reads nothing.
  The backend connects as the tables' owner (RLS does not apply to it), so isolation is enforced in the
  backend's queries and covered by two-account tests.
- No data deleted. New columns are nullable and added by the existing startup column migration.

## Approaches
1. **Accounts in the existing backend (chosen).** Users and sessions tables, PBKDF2 hashes, random session
   tokens stored hashed (so logout is real). Works the same locally and live; no new service.
2. Supabase Auth. Email verification and password reset for free, but adds supabase-js and keys to the
   frontend, needs Supabase for local development (today local runs on SQLite), and the backend would still
   have to verify its tokens.
3. Per-user Postgres RLS policies with a restricted database login. Defence in depth, but every query path
   (indexing, the WhatsApp poller) must set the user, SQLite can't do it, and the backend is already the only
   door. Not now.

## Decided how
- Token: `secrets.token_urlsafe(32)`, sent as `Authorization: Bearer`; the database keeps only its SHA-256.
- Frontend keeps the token in a `cortexai-session` cookie on its own domain (SameSite=Lax, Secure on https),
  so a Next.js proxy can redirect signed-out visitors before rendering. The API never reads cookies.
- Login rate limit: 10 failed attempts per email per 15 minutes, counted in the database (works on Vercel).
- Login errors never say whether an email has an account (registration must, to say "already registered").
- `APP_PASSWORD` is retired.

## Left to the builder
Exact page copy and layout (match the current login page), table and column names, test structure.

## Revision after the security review (2026-12-22)
The first build made the account whose email equals `OWNER_EMAIL` the owner. A review showed that with open,
unverified sign-up, anyone registering that email first (for example right after a deploy) would become owner and,
through the Database page, could read every user's data. Ownership is now a flag set only by
`python -m app.make_owner`, which needs database access; `OWNER_EMAIL` is gone. The review also found parallel
login guesses slipping past the limit (the attempt was counted after the slow hash); attempts are now recorded
first. Known limit: 10 wrong passwords lock that email for 15 minutes, so anyone can temporarily lock an account.
