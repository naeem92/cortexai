from app.services.chunking import chunk_pages, headings, split_text
from app.services.extraction import clean, extract, strip_repeated_lines


def test_split_respects_size_and_overlaps():
    text = " ".join(f"word{i}" for i in range(2000))
    chunks = split_text(text, size=500, overlap=100)
    assert len(chunks) > 1
    assert all(len(c) <= 500 for c in chunks)
    # consecutive chunks share text, starting on a word boundary
    assert chunks[1].split()[0] in chunks[0]


def test_split_prefers_headings_and_paragraphs():
    text = "# Intro\n\n" + "a" * 300 + "\n# Refunds\n\n" + "b" * 300
    chunks = split_text(text, size=400, overlap=0)
    assert chunks[0].startswith("# Intro")
    assert chunks[1].startswith("# Refunds")


def test_short_text_is_one_chunk():
    assert split_text("hello world", 500, 100) == ["hello world"]


def test_chunk_pages_keeps_page_numbers_and_global_index():
    chunks = chunk_pages([(1, "page one"), (2, "page two")], 500, 50)
    assert [(c.page_number, c.index) for c in chunks] == [(1, 0), (2, 1)]


def test_clean_normalises_whitespace_and_hyphenation():
    assert clean("refund-\nable   items\n\n\n\nnext\x00") == "refundable items\n\nnext"


def test_extract_pdf_pages(tmp_path):
    import fitz

    pdf = fitz.open()
    for text in ("First page text", "Second page text"):
        pdf.new_page().insert_text((72, 72), text)
    path = tmp_path / "a.pdf"
    pdf.save(path)
    assert extract(path.read_bytes(), "pdf") == [(1, "First page text"), (2, "Second page text")]


def test_extract_docx_headings_and_tables(tmp_path):
    import docx

    d = docx.Document()
    d.add_heading("Policy", level=1)
    d.add_paragraph("Body text.")
    table = d.add_table(rows=1, cols=2)
    table.rows[0].cells[0].text, table.rows[0].cells[1].text = "Plan", "Price"
    path = tmp_path / "a.docx"
    d.save(path)
    [(page, text)] = extract(path.read_bytes(), "docx")
    assert page is None
    assert text == "# Policy\n\nBody text.\n\nPlan | Price"


def test_extract_txt_falls_back_to_cp1252(tmp_path):
    path = tmp_path / "a.txt"
    path.write_bytes("caf\xe9".encode("cp1252"))
    assert extract(path.read_bytes(), "txt") == [(None, "café")]


def test_running_headers_are_removed_but_body_bullets_and_numbers_stay():
    header = "ACME Handbook | Version 0.4\n© 2026 ACME. All rights reserved."
    pages = [(n, header + f"\nSECTION {n}\nSection {n} body\n•\n42") for n in range(1, 6)]
    for _, text in strip_repeated_lines(pages):
        assert "ACME Handbook" not in text and "rights reserved" not in text
        assert "SECTION" in text and "body" in text and "•" in text and "42" in text
    assert strip_repeated_lines(pages[:2]) == pages[:2]  # too few pages to tell what repeats


def test_headings_are_detected_without_false_positives():
    text = "SECTION 7\nCompensation & Benefits\n\n7.1 Pay Philosophy\nWe pay fairly.\n3.5 days of leave.\n## Notes"
    assert [(lvl, title) for _, _, lvl, title in headings(text)] == [
        (1, "SECTION 7 Compensation & Benefits"),
        (2, "7.1 Pay Philosophy"),
        (2, "Notes"),
    ]


def test_chunks_carry_their_section_across_pages():
    pages = [
        (1, "SECTION 7\nCompensation & Benefits\n\n7.3 Paid Time Off\nAnnual and sick leave."),
        (2, "Sick leave needs a doctor's note."),  # continues 7.3 on the next page
        (3, "SECTION 8\nConduct\n\nBe kind."),
    ]
    c = chunk_pages(pages, 500, 50)
    assert c[0].text.startswith("SECTION 7")  # opens with its own section: no prefix
    assert c[1].text == "[SECTION 7 Compensation & Benefits › 7.3 Paid Time Off]\nSick leave needs a doctor's note."
    assert c[2].text.startswith("SECTION 8")


def test_overlap_text_gets_the_section_it_came_from():
    body = " ".join(["Payroll detail sentence."] * 12)
    page = f"SECTION 7\nPay\n\n7.4 Payroll\n{body}\n7.5 Benefits\nHealth cover details."
    chunks = chunk_pages([(1, page)], 300, 80)
    for c in chunks[1:]:
        before_75 = c.text.split("7.5 Benefits")[0]
        if "Payroll detail" in before_75:  # chunk starts inside 7.4
            assert "7.4 Payroll]" in c.text.splitlines()[0]
