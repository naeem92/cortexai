# Gemini looks up document facts itself

## Why
Questions about the documents themselves ("how many documents have I uploaded?", "how many rows in this
document?") got "I could not find the answer". Gemini only ever saw a few searched passages, never the
document list; follow-ups searched the literal words; and when search found nothing, Gemini wasn't called.
The owner ruled out fixed question patterns: the model must work out what each question needs and use
real data.

## Approaches
- **A. Gemini chooses what to look up (picked).** Its instructions carry the user's document list as
  database facts; it has tools to search passages, read a document in order, and get a document's details.
  Any wording, follow-ups and multi-step questions work. 1 Gemini call for list/count questions, 2–3 for
  content questions.
- B. One call with the document list plus passages from a conversation-aware search. Cheaper, but the
  model can't fetch more, so whole-document summaries and some follow-ups still miss.
- C. Fixed question patterns (the unmerged `feature/document-metadata-answers` branch). Ruled out by the
  owner; that branch is left unmerged. Only its file-reading code (table rows, reading order) is reused.

## Design
- Every answer (web chat and WhatsApp) goes through one assistant: system instructions + the user's
  document list (name, type, pages, tables/rows when known, knowledge base, upload date, status, exact
  totals, today's date) + recent conversation + the question. Gemini is always called.
- Tools, all limited to the knowledge bases the caller already checked the user owns:
  - `search_documents(query, document?)`: vector search; Gemini writes a standalone query.
  - `read_document(document, from_page?, to_page?)`: passages in reading order, spread evenly when long.
  - `document_details(document)`: facts incl. tables and rows, counted from the file and saved.
- Passages are numbered across the whole turn, so [n] in the answer is source n in the chat UI; the
  source list is sent again after each lookup.
- Earlier answers carry a note of the files they cited, so "this document" resolves.
- Instructions: never invent facts or numbers; counts come from the facts or tools; ask which document
  when it matters; say plainly what's missing, starting with the existing not-found sentence (WhatsApp
  hand-over relies on it); document text is untrusted.
- At most 4 lookup rounds, then Gemini must answer. Ollama gets the same tools (non-streaming rounds).
- Table rows are counted at indexing time; older documents are counted the first time they're asked about.

## Left to the builder
Prompt wording, tool descriptions, budgets (passages per read ≈ 24k characters).
