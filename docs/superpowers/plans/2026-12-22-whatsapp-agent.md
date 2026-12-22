# WhatsApp Agent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Answer WhatsApp messages from the selected knowledge bases and manage the agent from a dashboard section.

**Architecture:** A public, signature-checked webhook router plus a password-protected management router in
`backend/app/api/whatsapp.py`. The logic lives in `backend/app/services/whatsapp.py`: config, Graph API calls,
formatting, and `compose_reply()`, which the webhook and the Test tab share. Data goes in the existing
conversations/messages/settings tables, with added columns. The frontend is a tabbed `/whatsapp` page.

**Tech Stack:** FastAPI, SQLAlchemy, httpx (Graph API), existing retrieval + Gemini; Next.js 16, Tailwind v4, lucide-react.

**Spec:** `docs/superpowers/specs/2026-12-22-whatsapp-agent-design.md`

## Global Constraints
- Graph API base: `https://graph.facebook.com/v23.0`.
- Webhook path: `/api/v1/whatsapp/webhook` (GET verify, POST receive), no app password; POST requires a valid `X-Hub-Signature-256`.
- Every other `/api/v1/whatsapp/*` route requires the app password (existing `require_password`).
- Secrets (`access_token`, `app_secret`) are never returned by the API; only `*_set: bool`.
- No knowledge base selected ⇒ the agent replies that it isn't set up yet; it never searches all knowledge bases.
- WhatsApp text body ≤ 4096 chars.
- Web chat list (`GET /conversations`) shows only `channel == "web"`.

## Review Focus
- Meta retries the same message while the first reply is still being generated → exactly one reply (unique `wa_message_id`).
- A message to a contact in `needs_human`/`human` status → stored, no AI reply.
- Gemini rate-limit error mid-reply → the contact gets the busy message, the webhook still returns 200.
- Staff reply more than 24 h after the contact's last message → refused with a clear 409 message.
- Existing database (SQLite and Postgres) without the new columns → columns added at startup, web chat still works.

---

### Task 1: Schema + config storage
**Files:** Modify `backend/app/models.py`, `backend/app/main.py`; Create `backend/app/services/whatsapp.py` (config part); Test `backend/tests/test_whatsapp.py`
**Produces:** `Conversation.channel|wa_id|contact_name|status`, `Message.kind|wa_message_id|response_ms`;
`WhatsAppConfig` dataclass; `get_config(db) -> WhatsAppConfig`; `save_config(db, values: dict) -> WhatsAppConfig`.
- [ ] Test: a new database has the columns; `save_config` keeps secrets when given "" and never exposes them via the API.
- [ ] Startup adds missing columns with `ALTER TABLE … ADD COLUMN` (both dialects), plus `CREATE UNIQUE INDEX IF NOT EXISTS` on `messages.wa_message_id`.
- [ ] `list_conversations` filters `channel == "web"`.

### Task 2: Reply logic
**Files:** `backend/app/services/whatsapp.py`
**Produces:** `compose_reply(db, cfg, text, history, last_kind) -> Reply(kind, text, hits, handover)`
where kind ∈ `welcome|answer|not_found|handover|not_configured|error`; `to_whatsapp(markdown, hits) -> str`.
- [ ] Tests: greeting → welcome; handover keyword → handover; answer uses only `cfg.knowledge_base_ids`; second not_found in a row → handover when enabled; no KBs → not_configured; LLM error → error kind with busy text.
- [ ] `to_whatsapp`: `**x**`→`*x*`, headings→`*x*`, keeps `[n]`, appends `[n] file (p. N)` for cited sources only, truncates to 4096.

### Task 3: Webhook
**Files:** `backend/app/api/whatsapp.py`, `backend/app/main.py`
- [ ] Tests: GET verify ok/403; POST bad/missing signature → 401; text message → stored + one send (Graph mocked); same message ID twice → one reply; contact in human status → no send; non-text → "text only" reply; disabled agent → nothing.
- [ ] Mark read + typing indicator before composing.

### Task 4: Management API
- [ ] `GET/PUT /whatsapp/config`, `GET /whatsapp/connection` (Graph phone info), `GET /whatsapp/conversations`,
  `GET /whatsapp/conversations/{id}`, `POST …/{id}/reply`, `POST …/{id}/status`, `POST /whatsapp/test`, `GET /whatsapp/analytics`.
- [ ] Tests: reply outside 24 h → 409; reply sends + sets status `human`; analytics counts by kind and per day; test endpoint never sends.

### Task 5: Frontend
**Files:** `frontend/lib/api.ts`, `frontend/components/sidebar.tsx`, `frontend/components/ui.tsx` (move `Section`/`Field` from settings), `frontend/app/whatsapp/*`
- [ ] Tabs: Conversations, Agent, Test, Analytics, Connection (Connection first while not connected).
- [ ] `tsc`, `eslint`, browser check at desktop and phone width.
