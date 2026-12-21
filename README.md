# CortexAI

A private, local-first RAG assistant. Upload PDF, DOCX, TXT or Markdown files, then ask questions and get answers that cite the passages they came from. Everything runs on your computer with Ollama. No paid APIs, no cloud.

**Stack:** Next.js + Tailwind (frontend) · FastAPI + SQLAlchemy/SQLite (backend) · ChromaDB (vectors) · Ollama (`qwen2.5:3b` for chat, `nomic-embed-text` for embeddings) · PyMuPDF / python-docx (parsing)

## 1. Choose the AI provider

**Option A: Google Gemini (free tier, no install).** Get a key at https://aistudio.google.com/apikey, then in `backend/.env` set:

```
LLM_PROVIDER=gemini
GEMINI_API_KEY=your-key
```

Document text and questions are sent to Google. On the free tier, Google may use that content to improve its products, so don't upload confidential documents in this mode. Free-tier rate limits are low; large documents index slowly because CortexAI waits and retries when it hits them.

**Option B: Ollama (local, fully private).** Install Ollama and pull the models:

Download Ollama from https://ollama.com/download, start it, then run:

```bash
ollama pull qwen2.5:3b
ollama pull nomic-embed-text
```

## 2. Start the backend

```bash
cd backend
python3 -m venv .venv                       # Python 3.9+ (3.11+ recommended)
.venv/bin/pip install -r requirements.txt
cp .env.example .env                        # optional: change models or limits
.venv/bin/uvicorn app.main:app --reload --port 8000
```

API docs: http://localhost:8000/docs

## 3. Start the frontend

```bash
cd frontend
npm install
npm run dev            # http://localhost:3000  (or: npm run dev -- -p 3001 if 3000 is busy)
```

Open the app, create a knowledge base, drop in documents, and once they show **Indexed**, ask questions in **Chat**.

## How it works

| Step | Where |
|---|---|
| Upload: type/size/signature checks, stored under a server-generated name | `backend/app/api/documents.py` |
| Extract text with page numbers (PDF, running headers/footers removed), headings + tables (DOCX) | `backend/app/services/extraction.py` |
| Chunk (~300 tokens, ~50 overlap; headings → paragraphs → sentences), each prefixed with its section, e.g. `[SECTION 7 Compensation & Benefits › 7.3 Leave]` | `backend/app/services/chunking.py` |
| Embed locally and store in ChromaDB (one collection per embedding model) | `backend/app/services/ingestion.py`, `vectorstore.py` |
| Retrieve top-k by cosine similarity, filtered by knowledge base and a relevance cut-off | `backend/app/services/retrieval.py` |
| Grounded prompt; retrieved text is wrapped as untrusted `<source>` content | `backend/app/services/generation.py` |
| Stream the answer + sources (NDJSON), save history and citations | `backend/app/api/chat.py` |

If nothing passes the relevance cut-off, CortexAI answers "I could not find the answer…" without calling the model. Tune **Passages per answer** and **Relevance cut-off** in Settings against your own questions.

## Tests

```bash
cd backend && .venv/bin/python -m pytest -q
```

The tests use a fake embedding model and a fake LLM. They cover chunking, PDF/DOCX/TXT extraction, the upload → index → ask → cite flow, abstaining, knowledge-base filtering, re-indexing without duplicates, deletion, upload validation, and Ollama-down errors with retry.

## Data and privacy

All data lives in `backend/data/` (SQLite database, ChromaDB vectors, uploaded files). Back up that folder; it's git-ignored. The API only accepts browser requests from `localhost` pages, and uvicorn listens on 127.0.0.1 by default. Don't expose it to the internet: there is no login (single-user mode).

## Not built yet (from the guide's "future enhancements")

Keyword/hybrid search, reranking, website crawling, OCR for scanned PDFs, multi-user accounts, LangGraph agents, and Alembic migrations (the schema is created on startup).
