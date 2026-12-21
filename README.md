# CortexAI

A RAG (retrieval-augmented generation) knowledge assistant. Upload PDF, DOCX, TXT or Markdown files into knowledge bases, then ask questions and get answers that cite the exact passages they came from. Answers and embeddings come from the **Google Gemini API**; your files, database and search index stay in the project's local `backend/data/` folder.

**Stack:** Next.js 16 + Tailwind CSS (frontend) · FastAPI + SQLAlchemy/SQLite (backend) · ChromaDB (vector search) · Google Gemini API (`gemini-flash-lite-latest` for answers, `gemini-embedding-001` for embeddings) · PyMuPDF / python-docx (text extraction)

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
.venv/bin/pip install -r requirements.txt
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
| `DATABASE_URL` | `sqlite:///./data/cortexai.db` | SQLite database |
| `UPLOAD_DIR` | `./data/uploads` | Where uploaded files are stored |
| `CHROMA_DIR` | `./data/chroma` | Where the vector index is stored |

Frontend: `frontend/.env.example` holds `NEXT_PUBLIC_API_URL` (default `http://localhost:8000/api/v1`), needed only if the backend runs elsewhere.

The **Settings** page can change the chat and embedding models (its list shows the models your key can use), how many passages each answer uses, and the relevance cut-off. Each embedding model has its own search index, so after changing it, click **Re-index all**.

## Gemini API usage and limits

CortexAI calls the Gemini REST API (`generativelanguage.googleapis.com/v1beta`) directly with `httpx`; no Google SDK is needed.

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
| Upload: type/size/signature checks, stored under a server-generated name | `backend/app/api/documents.py` |
| Extract text with page numbers (PDF, running headers/footers removed), headings + tables (DOCX) | `backend/app/services/extraction.py` |
| Chunk (~300 tokens, ~50 overlap; headings → paragraphs → sentences), each prefixed with its section, e.g. `[SECTION 7 Compensation & Benefits › 7.3 Leave]` | `backend/app/services/chunking.py` |
| Embed with Gemini and store in ChromaDB (one collection per embedding model) | `backend/app/services/ingestion.py`, `llm.py`, `vectorstore.py` |
| Retrieve top-k by cosine similarity, filtered by knowledge base and a relevance cut-off | `backend/app/services/retrieval.py` |
| Grounded prompt; retrieved text is wrapped as untrusted `<source>` content | `backend/app/services/generation.py` |
| Stream the answer + sources (NDJSON), save history and citations | `backend/app/api/chat.py` |
| Read-only browser for the SQLite tables (the **Database** page) | `backend/app/api/database.py` |

If no passage passes the relevance cut-off, CortexAI answers "I could not find the answer…" without calling the model.

## Tests

```bash
cd backend && .venv/bin/python -m pytest -q
```

The tests need no API key and make no network calls. They use a fake embedding model, a fake answer model, and a fake Gemini server. They cover chunking and section labels, PDF/DOCX/TXT extraction, the upload → index → ask → cite flow, abstaining, knowledge-base filtering, re-indexing without duplicates, deletion, upload validation, the read-only database view, and Gemini request handling: batching, rate-limit and overload retries, a bad or missing key, and blocked answers.

## Data and privacy

- **Stored locally:** uploaded files, the SQLite database and the ChromaDB index, all in `backend/data/` (git-ignored). Back up that folder.
- **Sent to Google:** the text of your documents (when indexing) and your questions with the retrieved passages (when answering) go to the Gemini API. On the free tier, Google may use this content to improve its products, so don't upload confidential documents unless your Google terms allow it.
- **No login:** CortexAI is single-user. The API accepts browser requests only from `localhost` pages and uvicorn listens on 127.0.0.1 by default. Don't expose it to the internet.

## Not built yet

Keyword/hybrid search, reranking, website crawling, OCR for scanned PDFs, multi-user accounts, LangGraph agents, and Alembic migrations (the schema is created on startup).
