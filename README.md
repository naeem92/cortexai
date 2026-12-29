# DocsBrain

A RAG (retrieval-augmented generation) knowledge assistant. Upload PDF, DOCX, TXT or Markdown files into knowledge bases, then ask questions and get answers that cite the exact passages they came from. Answers and embeddings come from the **Google Gemini API**; your files, database and search index stay in the project's local `backend/data/` folder.

**Stack:** Next.js 16 + Tailwind CSS (frontend) · FastAPI + SQLAlchemy (backend) · SQLite + ChromaDB on your computer, or Supabase Postgres + pgvector when deployed · Google Gemini API (`gemini-flash-lite-latest` for answers, `gemini-embedding-001` for embeddings) · PyMuPDF / python-docx (text extraction)

## Requirements

- Python 3.9 or newer (3.11+ recommended)
- Node.js 20.9 or newer
- A Google Gemini API key. The free tier works; see [Gemini API usage](#gemini-api-usage-and-limits).

## 1. Get a Gemini API key

Create a key at https://aistudio.google.com/apikey.

## 2. Start the backend

```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements-local.txt
cp .env.example .env          # then paste your key after GEMINI_API_KEY=
.venv/bin/uvicorn app.main:app --reload --reload-include .env --port 8000
```

API docs: http://localhost:8000/docs. With `--reload-include .env`, the backend restarts by itself when you edit `.env`.

## 3. Start the frontend

```bash
cd frontend
npm install
npm run dev            # http://localhost:3000  (or: npm run dev -- -p 3001 if 3000 is busy)
```

Open the app. The sidebar should show **Gemini ready**. Create a knowledge base, drop in documents, and once they show **Indexed**, ask questions in **Chat**.

## Configuration

Backend settings live in `backend/.env` (copy from `backend/.env.example`):

| Variable | Default | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | *(required)* | Your Gemini API key. `backend/.env` is git-ignored; never commit it. |
| `GEMINI_CHAT_MODEL` | `gemini-flash-lite-latest` | Model that writes answers |
| `GEMINI_EMBED_MODEL` | `gemini-embedding-001` | Model that turns text into vectors for search |
| `MAX_UPLOAD_MB` | `20` | Largest file accepted |
| `DATABASE_URL` | `sqlite:///./data/cortexai.db` | SQLite locally, or a Supabase Postgres URI (see Deploy) |
| `CHROMA_DIR` | `./data/chroma` | Where the local vector index is stored (not used with Postgres) |
| `CORS_ORIGIN_REGEX` | localhost, any port | Which web pages may call the API |
| `WHATSAPP_AGENT_API_KEY` | *(empty)* | Optional. Your WhatsApp agent's API key (see WhatsApp). Environment only. |
| `WHATSAPP_POLL_SECRET` | *(empty)* | Optional. A long random string the scheduled poller sends; needed for any WhatsApp agent. |
| `AGENT_KEY_SECRET` | *(empty)* | Needed for users' own WhatsApp agents. A long random string that encrypts their Agent API Keys; changing it means everyone reconnects. |

Frontend: `frontend/.env.example` holds `NEXT_PUBLIC_API_URL` (default `http://localhost:8000/api/v1`), needed only if the backend runs elsewhere.

The **Settings** page can change the chat and embedding models (its list shows the models your key can use), how many passages each answer uses, and the relevance cut-off. Each embedding model has its own search index, so after changing it, click **Re-index all**.

## Gemini API usage and limits

DocsBrain calls the Gemini REST API (`generativelanguage.googleapis.com/v1beta`) directly with `httpx`; no Google SDK is needed.

| Step | Endpoint | Details |
|---|---|---|
| Index a document | `models/{embed model}:batchEmbedContents` | 20 passages per request, task type `RETRIEVAL_DOCUMENT`, 768-dimension vectors |
| Embed a question | `models/{embed model}:batchEmbedContents` | Task type `RETRIEVAL_QUERY` |
| Answer | `models/{chat model}:streamGenerateContent?alt=sse` | Streamed, temperature 0.1, grounded system prompt |
| Status check | `models` | Lists the models your key can use (cached for 60 s) |

The free tier has low rate limits, roughly 100 requests and 30,000 embedding tokens per minute for embeddings. Check your current limits in [Google AI Studio](https://aistudio.google.com).

- **Indexing** waits and retries when Gemini reports a rate limit, so a large document can take a few minutes instead of failing.
- **Chat** retries twice when Gemini is temporarily overloaded, then shows a clear error. If a model is often overloaded or unavailable to your key, choose another one on the Settings page.

## How it works

| Step | Where |
|---|---|
| Upload: type/size/signature checks; the original file is stored in the database | `backend/app/api/documents.py` |
| Extract text with page numbers (PDF, running headers/footers removed), headings + tables (DOCX) | `backend/app/services/extraction.py` |
| Chunk (~300 tokens, ~50 overlap; headings → paragraphs → sentences), each prefixed with its section, e.g. `[SECTION 7 Compensation & Benefits › 7.3 Leave]` | `backend/app/services/chunking.py` |
| Embed with Gemini; store vectors in ChromaDB (local) or pgvector (Postgres), kept apart per embedding model | `backend/app/services/ingestion.py`, `llm.py`, `vectorstore.py` |
| Retrieve top-k by cosine similarity, filtered by knowledge base and a relevance cut-off | `backend/app/services/retrieval.py` |
| Grounded prompt; retrieved text is wrapped as untrusted `<source>` content | `backend/app/services/generation.py` |
| Stream the answer + sources (NDJSON), save history and citations | `backend/app/api/chat.py` |
| Read-only browser for the database tables (the **Database** page) | `backend/app/api/database.py` |

If no passage passes the relevance cut-off, DocsBrain answers "I could not find the answer…" without calling the model.

## Tests

```bash
cd backend && .venv/bin/python -m pytest -q
```

The tests need no API key and make no network calls. They use a fake embedding model, a fake answer model, and a fake Gemini server. They cover chunking and section labels, PDF/DOCX/TXT extraction, the upload → index → ask → cite flow, abstaining, knowledge-base filtering, re-indexing without duplicates, deletion, upload validation, the read-only database view, accounts (registration rules, sessions, logout, guessing limits), two-account data isolation on every route, indexing on Vercel, and Gemini request handling: batching, rate-limit and overload retries, a bad or missing key, and blocked answers.

## Data and privacy

- **Where data is stored:** on your computer, the SQLite database (including uploaded files) and the ChromaDB index are in `backend/data/` (git-ignored); back up that folder. When deployed, everything is in your Supabase database.
- **Sent to Google:** the text of your documents (when indexing) and your questions with the retrieved passages (when answering) go to the Gemini API. On the free tier, Google may use this content to improve its products, so don't upload confidential documents unless your Google terms allow it.
- **Accounts:** anyone can create an account (name, email, password with 8+ characters including a letter and a number). Passwords are stored as PBKDF2-SHA256 hashes; sessions last 30 days and end on sign-out; 10 wrong passwords lock that email for 15 minutes.
- **Private workspaces:** each account sees only its own knowledge bases, documents, chats and answers. The backend checks ownership on every request: someone else's item answers "not found", whatever ID is sent, and chat only searches your own documents.
- **The owner** also gets the WhatsApp agent, AI settings, re-index all and the Database page. The Database page shows every user's rows (never password hashes or sessions), so only the owner has it. Signing up can't make anyone owner, because emails aren't verified: register in the app, then run `python -m app.make_owner you@example.com` in `backend/` (it needs database access). That account also takes over the data made before accounts existed, which nobody sees until then.
- **Not included:** email verification and password reset.

## Deploy (Vercel + Supabase)

The backend and frontend are two Vercel projects. Supabase Postgres holds the tables, the uploaded files and the pgvector index, because Vercel functions keep no files between requests.

1. **Supabase:** create a project, then click **Connect → Transaction pooler** and copy the URI (port 6543). The backend creates its tables, the `vector` extension and the search index on first start. It also turns on row-level security, so Supabase's public Data API can't read the tables.
2. **Backend** (Vercel project with root `backend/`). Set these environment variables:
   - `DATABASE_URL`: the pooler URI.
   - `GEMINI_API_KEY`: your Gemini API key.
   - `MAX_UPLOAD_MB=4`: Vercel rejects request bodies over 4.5 MB.
   - `CORS_ORIGIN_REGEX`: your frontend's address, e.g. `https://cortexai\.vercel\.app`.

   `backend/vercel.json` runs the function in Frankfurt (`fra1`); change it to the region nearest your database.
3. **Frontend** (Vercel project with root `frontend/`): set `NEXT_PUBLIC_API_URL=https://<backend address>/api/v1`.

**On Vercel:**
- **Indexing:** a document is indexed during its upload request, so the upload takes as long as indexing does. The limit is 5 minutes per request.
- **Stuck documents:** a document left "processing" by a timeout can be retried after 10 minutes.
- **No API explorer:** `/docs` is turned off.

## WhatsApp

The **WhatsApp** page connects your WhatsApp agent (WhatsApp → Settings → Agents) through Meta's WhatsApp Agent Platform API. The agent answers from the knowledge bases you tick on the Agent tab, with sources. The page also has:

- **Conversations:** every chat with its history, times, and WhatsApp's delivery ticks (sent, delivered, read).
- **Take over:** reply by hand from the dashboard; the AI pauses for that chat until you hand it back. Handover words such as "human", or two unanswered questions in a row, hand a chat over automatically.
- **Test**, **Analytics** and **Connection** tabs. Test runs the real agent and sends nothing.

How it works, per Meta's Agent Platform manual:

- The API has no webhook. The backend long-polls `GET /agent/v1/updates` for messages and receipts, and answers with `POST /agent/v1/messages`. A Supabase schedule triggers a poll every 30 seconds. Locally, click **Check now** on the Connection tab.
- WhatsApp only lets an agent chat with the person who created it.
- Only one poller may run per agent, so don't run the schedule and a local poll at the same time. The first poll ignores messages sent before it.

**Setup:** put the key in `WHATSAPP_AGENT_API_KEY` and a random `WHATSAPP_POLL_SECRET` in the backend's environment (Vercel project settings, or `backend/.env`). Then run [`docs/whatsapp-agent-schedule.sql`](docs/whatsapp-agent-schedule.sql) once in Supabase, with your API host and the same secret.

Answers go to Gemini like the web chat does, and share its free-tier quota.

### Every user's private WhatsApp assistant

Any user can open **WhatsApp**, paste their own agent's API key and click **Connect Agent**. The key is checked with WhatsApp, encrypted with `AGENT_KEY_SECRET`, and never shown again (only its last 4 characters). Their agent answers from all of their own knowledge bases, and their chats appear on that page. Because an agent only chats with its creator, this is a private assistant for that user, not a channel for customers. A key can be connected to one account only. The same 30-second schedule polls the owner's agent and every user's agent side by side. The owner sees each user's connection status under **Users**, but never their keys.

## Not built yet

Keyword/hybrid search, reranking, website crawling, OCR for scanned PDFs, LangGraph agents, and Alembic migrations (the schema is created on startup).
