"""Gemini gets the user's real document facts and tools to look things up; it decides which to use."""

import io

import fitz

from app.db import SessionLocal
from app.models import Document
from tests.test_api import ask, make_kb, upload

TIMETABLE = "PLAY GROUP-GIRLS_timetable.pdf"


def table_pdf(rows=6, cols=4):
    pdf = fitz.open()
    page = pdf.new_page()
    x0, y0, w, h = 50, 80, 120, 24
    for r in range(rows + 1):
        page.draw_line((x0, y0 + r * h), (x0 + cols * w, y0 + r * h))
    for c in range(cols + 1):
        page.draw_line((x0 + c * w, y0), (x0 + c * w, y0 + rows * h))
    for r in range(rows):
        for c in range(cols):
            page.insert_text((x0 + c * w + 5, y0 + r * h + 16), f"Art class {r}{c}", fontsize=9)
    page.insert_text((50, 60), "PLAY GROUP GIRLS timetable", fontsize=14)
    return pdf.tobytes()


def text_pdf(pages=3):
    pdf = fitz.open()
    for i in range(pages):
        pdf.new_page().insert_text((50, 72), f"Handbook page {i + 1}: annual leave is twenty five days.", fontsize=11)
    return pdf.tobytes()


def table_docx(rows=4):
    import docx

    d = docx.Document()
    t = d.add_table(rows=rows, cols=2)
    for i, row in enumerate(t.rows):
        row.cells[0].text, row.cells[1].text = f"Name {i}", f"Shift {i}"
    buf = io.BytesIO()
    d.save(buf)
    return buf.getvalue()


def library(c):
    kb = make_kb(c, "School")
    for name, data in [("handbook.pdf", text_pdf(3)), ("rota.docx", table_docx(4)), (TIMETABLE, table_pdf(6))]:
        assert upload(c, kb, name, data).status_code == 201
    return kb


def system_prompt(llm_calls):
    return llm_calls[-1][0]["content"]


def test_the_model_sees_the_document_facts(new_user, llm_calls):
    alice, bob = new_user("Alice"), new_user("Bob")
    library(alice)
    llm_calls.script = []  # a count question needs no lookup
    ask(alice, "how many document i have uploaded?")
    facts = system_prompt(llm_calls)
    assert "Totals: 3 documents (3 indexed); 4 PDF pages in total" in facts
    # newest first, with pages, tables counted at indexing, and the latest marked
    assert facts.index(TIMETABLE) < facts.index("rota.docx") < facts.index("handbook.pdf")
    assert f'"{TIMETABLE}": PDF, 1 page, 1 table with 6 rows' in facts and "latest upload" in facts
    assert '"rota.docx": DOCX, no fixed pages, 1 table with 4 rows' in facts
    assert '"handbook.pdf": PDF, 3 pages, no tables' in facts

    llm_calls.script = []
    ask(bob, "How many documents have I uploaded?")
    assert "has not uploaded any documents" in system_prompt(llm_calls) and TIMETABLE not in system_prompt(llm_calls)


def test_document_details_counts_from_the_file(new_user, llm_calls):
    c = new_user("Mona")
    kb = library(c)
    upload(c, kb, "prices.md", b"# Prices\n\n| Item | Price |\n|---|---|\n| Tea | 2 |\n| Cake | 4 |\n")
    upload(c, kb, "notes.txt", b"First line\nSecond line\n\nThird line\n")
    with SessionLocal() as db:  # documents from before table counting: counted when first asked
        db.query(Document).update({Document.table_count: None, Document.table_rows: None})
        db.commit()
    llm_calls.script = [("document_details", {"document": "timetable"}), ("document_details", {"document": "prices.md"}),
                        ("document_details", {"document": "notes.txt"}), ("document_details", {"document": "budget.xlsx"})]
    ask(c, "how many rows in these?")
    timetable, prices, notes, missing = (r for _, _, r in llm_calls.results[-4:])
    assert (timetable["file_name"], timetable["tables"], timetable["table_rows_including_headers"], timetable["table_pages"]) == (TIMETABLE, 1, 6, [1])
    assert (prices["tables"], prices["table_rows_including_headers"]) == (1, 3)
    assert (notes["tables"], notes["non_empty_text_lines"]) == (0, 3)
    assert missing["error"].startswith('No document named "budget.xlsx"') and "rota.docx" in missing["error"]
    llm_calls.script = []
    ask(c, "thanks")
    assert '"prices.md": MD, no fixed pages, 1 table with 3 rows' in system_prompt(llm_calls)  # saved


def test_unreadable_files_are_reported_not_guessed(new_user, llm_calls):
    c = new_user("Mona")
    kb = library(c)
    with SessionLocal() as db:
        db.query(Document).filter_by(filename="rota.docx").update({Document.file_data: None, Document.table_count: None})
        db.commit()
    llm_calls.script = [("document_details", {"document": "rota.docx"})]
    ask(c, "how many rows in rota.docx", [kb])
    assert llm_calls.results[-1][2]["tables"] == "unknown: the original file could not be read"


def test_read_document_goes_in_page_order_and_numbers_sources_once(new_user, llm_calls):
    c = new_user("Mona")
    library(c)
    llm_calls.script = [("read_document", {"document": "handbook.pdf"}),
                        ("read_document", {"document": "handbook.pdf", "from_page": 2, "to_page": 2}),
                        ("search_documents", {"query": "annual leave", "document": "handbook.pdf"})]
    events, _ = ask(c, "Summarize the handbook, then page 2")
    whole, page2, search = (r for _, _, r in llm_calls.results[-3:])
    assert whole["passages"].index("Handbook page 1") < whole["passages"].index("Handbook page 3")
    assert "Handbook page 2" in page2["passages"] and "Handbook page 1" not in page2["passages"]
    sources = events["sources"]["sources"]
    assert [s["page_number"] for s in sources] == [1, 2, 3]  # page 2 again and the search reuse numbers
    assert '<source id="2" file="handbook.pdf" page="2">' in page2["passages"]
    assert {s.split('"')[0] for s in search["passages"].split('file="')[1:]} == {"handbook.pdf"}


def test_follow_ups_know_which_files_the_last_answer_cited(client, llm_calls):
    kb = make_kb(client)
    upload(client, kb)
    events, _ = ask(client, "How many days do customers have to request refunds?", [kb])
    ask(client, "How many rows are in this document?", [kb], events["conversation"]["conversation_id"])
    earlier_answer = llm_calls[-1][-2]
    assert earlier_answer == {"role": "assistant", "content": "The refund window is 30 days [1]."}  # nothing for it to copy
    assert system_prompt(llm_calls).endswith('Files the most recent answer cited: "policy.txt"')


def test_only_the_users_own_documents_can_be_looked_up(new_user, llm_calls):
    alice, bob = new_user("Alice"), new_user("Bob")
    library(alice)
    upload(bob, make_kb(bob, "Bob"), "bob-notes.txt", b"Bob's notes about annual leave.")
    llm_calls.script = [("read_document", {"document": TIMETABLE}), ("document_details", {"document": "handbook.pdf"}),
                        ("search_documents", {"query": "annual leave twenty five days"})]
    ask(bob, "what's in the timetable?")
    read, details, search = (r for _, _, r in llm_calls.results[-3:])
    assert "error" in read and "error" in details and "bob-notes.txt" in read["error"]
    assert "handbook" not in search["passages"] and "bob-notes.txt" in search["passages"]
