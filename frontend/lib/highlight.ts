/**
 * Finds a search passage inside a PDF page's text, so the viewer can highlight it.
 *
 * The passage was extracted by the backend; PDF.js splits the same page into text items with
 * different spacing, line breaks and ligatures. Both sides are reduced to lowercase letters and
 * digits, then the passage is located in 32-character segments, in order, plus its last 32
 * characters, so a few mismatched characters (hyphenation, a header) only lose one segment.
 */

const SEGMENT = 32;

/** Lowercase letters and digits only; NFKD splits ligatures ("ﬁ" → "fi") and accents. */
export const normalize = (s: string) =>
  s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

/** Drops the "[Section › Subsection]" line the backend prepends to chunks; it is not in the PDF. */
export const stripBreadcrumb = (passage: string) => passage.replace(/^\[[^\]\n]*\]\n/, "");

/**
 * Returns the indices of the text items that make up `passage`, or an empty array if it can't be
 * found. `items` are the page's text items in reading order (PDF.js `textContentItemsStr`).
 */
export function findPassage(items: string[], passage: string): number[] {
  const owner: number[] = []; // owner[i] = item index of the i-th normalized character
  let text = "";
  items.forEach((item, i) => {
    const n = normalize(item);
    text += n;
    for (let k = 0; k < n.length; k++) owner.push(i);
  });
  const target = normalize(stripBreadcrumb(passage));
  if (!target || !text) return [];

  let start = -1;
  let end = -1;
  let from = 0;
  for (let i = 0; i < target.length; i += SEGMENT) {
    const segment = target.slice(i, i + SEGMENT);
    if (segment.length < 8 && start >= 0) break; // a tiny tail adds nothing but false matches
    const at = text.indexOf(segment, from);
    if (at < 0) continue;
    if (start < 0) start = at;
    end = at + segment.length;
    from = end;
  }
  // Segments after a mismatch no longer line up with the page text, so look for the true end too.
  const tail = text.indexOf(target.slice(-SEGMENT), Math.max(start, 0));
  if (tail >= 0) {
    if (start < 0) start = tail;
    end = Math.max(end, tail + Math.min(SEGMENT, target.length));
  }
  if (start < 0) return [];
  return [...new Set(owner.slice(start, end))];
}
