"use client";

import "pdfjs-dist/web/pdf_viewer.css";
import { AlertTriangle, ExternalLink, FileText, Highlighter, LocateFixed } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { ErrorBanner, Loading, Skeleton, Spinner } from "@/components/ui";
import { api, fileLink, rememberedPassage, type Doc } from "@/lib/api";
import { findPassage } from "@/lib/highlight";

type Pdfjs = typeof import("pdfjs-dist");
type Size = { width: number; height: number };

async function loadPdfjs(): Promise<Pdfjs> {
  const pdfjs = await import("pdfjs-dist"); // browser-only: loaded on demand, never during server render
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  return pdfjs;
}

export default function ViewerPage() {
  return (
    <Suspense>
      <Viewer />
    </Suspense>
  );
}

/** Full-screen PDF viewer: opens at `page` and highlights the search passage `chunk`, if given. */
function Viewer() {
  const params = useSearchParams();
  const docId = params.get("doc") ?? "";
  const target = Math.max(1, Number(params.get("page")) || 1);
  const chunkId = params.get("chunk");
  const asUser = params.get("user"); // the owner reading another account's document

  const [doc, setDoc] = useState<Doc | null>(null);
  const [pdf, setPdf] = useState<{ pdfjs: Pdfjs; file: PDFDocumentProxy; sizes: Size[] } | null>(null);
  const [passage, setPassage] = useState<string | null>(null);
  const [loadError, setError] = useState<string | null>(null);
  const error = docId ? loadError : "No document was given.";
  const [found, setFound] = useState<boolean | null>(null); // null until the cited page has been searched
  const [current, setCurrent] = useState(target);
  const [width, setWidth] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const highlight = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!docId) return;
    let cancelled = false;
    let loading: { destroy: () => Promise<void> } | null = null;
    (async () => {
      try {
        const d = await api.document(docId, asUser);
        if (cancelled) return;
        setDoc(d);
        if (d.file_type !== "pdf") return; // shown as "open the file" below
        const [bytes, chunks, pdfjs] = await Promise.all([
          api.fileBytes(docId, asUser),
          chunkId ? api.chunks(docId, asUser) : Promise.resolve(null),
          loadPdfjs(),
        ]);
        if (cancelled) return;
        setPassage(chunks?.find((c) => c.id === chunkId)?.content ?? (chunkId ? rememberedPassage(chunkId) : null));
        const task = pdfjs.getDocument({ data: bytes });
        loading = task;
        const file = await task.promise;
        // shortcut: sizes every page up front so the jump to the cited page lands exactly; a PDF with
        // thousands of pages would want lazy sizing.
        const sizes = await Promise.all(
          Array.from({ length: file.numPages }, (_, i) =>
            file.getPage(i + 1).then((p) => {
              const v = p.getViewport({ scale: 1 });
              return { width: v.width, height: v.height };
            }),
          ),
        );
        if (!cancelled) setPdf({ pdfjs, file, sizes });
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
      loading?.destroy();
    };
  }, [docId, chunkId, asUser]);

  // Pages fill the available width, up to a comfortable reading size.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setWidth(Math.min(el.clientWidth - 32, 960)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Open at the cited page.
  const jumped = useRef(false);
  useEffect(() => {
    if (!pdf || !width || jumped.current) return;
    jumped.current = true;
    document.getElementById(`page-${Math.min(target, pdf.file.numPages)}`)?.scrollIntoView({ block: "start" });
  }, [pdf, width, target]);

  const centered = useRef(false);
  const onSearched = useCallback((ok: boolean, first: HTMLElement | null) => {
    setFound(ok);
    highlight.current = first;
    if (ok && first && !centered.current) {
      centered.current = true;
      first.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, []);

  const pages = pdf?.file.numPages ?? 0;
  const citedPage = Math.min(target, pages || target);

  return (
    <div className="flex h-full flex-col bg-neutral-100">
      <header className="z-10 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-neutral-200 bg-white px-4 py-3 sm:px-6">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="rounded-lg bg-brand-50 p-2 text-brand-600">
            <FileText className="size-4" />
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold text-neutral-900" title={doc?.filename}>
              {doc?.filename ?? <Skeleton className="h-4 w-48" />}
            </h1>
            <p className="text-xs text-neutral-500">{pages ? `Page ${current} of ${pages}` : "Opening document…"}</p>
          </div>
        </div>
        {chunkId && pdf && <PassageStatus found={found} passageKnown={passage !== null} page={citedPage} />}
        <div className="flex items-center gap-2">
          {found && (
            <button
              type="button"
              className="btn btn-secondary px-3 py-1.5 text-xs"
              onClick={() => highlight.current?.scrollIntoView({ block: "center", behavior: "smooth" })}
            >
              <LocateFixed className="size-3.5" /> Go to passage
            </button>
          )}
          {doc && (
            <a
              {...fileLink(doc.id, citedPage, asUser)}
              className="btn btn-ghost px-3 py-1.5 text-xs"
              title="Open the file in a new tab"
            >
              <ExternalLink className="size-3.5" /> Open file
            </a>
          )}
        </div>
      </header>

      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-4 py-6">
        {error && (
          <div className="mx-auto max-w-2xl">
            <ErrorBanner message={error} />
          </div>
        )}
        {doc && doc.file_type !== "pdf" && (
          <div className="mx-auto max-w-md rounded-xl bg-white p-6 text-center text-sm text-neutral-600 shadow-sm">
            This viewer shows PDFs.{" "}
            <a {...fileLink(doc.id, null, asUser)} className="font-medium text-brand-600 hover:underline">
              Open {doc.filename}
            </a>{" "}
            instead.
          </div>
        )}
        {!pdf && !error && (!doc || doc.file_type === "pdf") && (
          <Loading label="Opening document" className="mx-auto flex max-w-[960px] flex-col gap-6">
            {[0, 1].map((i) => (
              <div key={i} className="aspect-[1/1.3] w-full rounded-sm bg-white p-10 shadow-sm">
                <Skeleton className="h-6 w-1/2" />
                <Skeleton className="mt-6 h-3.5 w-full" />
                <Skeleton className="mt-2 h-3.5 w-11/12" />
                <Skeleton className="mt-2 h-3.5 w-4/5" />
              </div>
            ))}
          </Loading>
        )}
        {pdf && width > 0 && (
          <div className="flex flex-col items-center gap-6">
            {pdf.sizes.map((size, i) => (
              <PdfPage
                key={i}
                pdfjs={pdf.pdfjs}
                file={pdf.file}
                number={i + 1}
                size={size}
                width={width}
                passage={chunkId && i + 1 === citedPage ? passage : undefined}
                onSearched={onSearched}
                onVisible={setCurrent}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function PassageStatus({ found, passageKnown, page }: { found: boolean | null; passageKnown: boolean; page: number }) {
  if (!passageKnown)
    return (
      <span className="flex items-center gap-1.5 text-xs text-amber-700">
        <AlertTriangle className="size-3.5" /> This passage changed after re-indexing. Showing page {page}.
      </span>
    );
  if (found === null)
    return (
      <span className="flex items-center gap-1.5 text-xs text-neutral-500">
        <Spinner className="size-3.5 text-brand-500" /> Finding the passage…
      </span>
    );
  return found ? (
    <span className="flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800">
      <Highlighter className="size-3.5" /> Passage highlighted on page {page}
    </span>
  ) : (
    <span className="flex items-center gap-1.5 text-xs text-amber-700">
      <AlertTriangle className="size-3.5" /> Couldn’t match the exact text. Showing page {page}.
    </span>
  );
}

/**
 * One page: drawn (canvas plus selectable text layer) only once it is near the screen.
 * `passage` is set only on the cited page: its text is searched there and highlighted.
 */
function PdfPage({
  pdfjs,
  file,
  number,
  size,
  width,
  passage,
  onSearched,
  onVisible,
}: {
  pdfjs: Pdfjs;
  file: PDFDocumentProxy;
  number: number;
  size: Size;
  width: number;
  passage?: string | null;
  onSearched: (found: boolean, first: HTMLElement | null) => void;
  onVisible: (page: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const scale = width / size.width;

  useEffect(() => {
    const el = box.current!;
    const nearby = new IntersectionObserver(([e]) => e.isIntersecting && setNear(true), { rootMargin: "1200px 0px" });
    const visible = new IntersectionObserver(([e]) => e.isIntersecting && onVisible(number), { threshold: 0.5 });
    nearby.observe(el);
    visible.observe(el);
    return () => {
      nearby.disconnect();
      visible.disconnect();
    };
  }, [number, onVisible]);

  useEffect(() => {
    if (!near) return;
    let cancelled = false;
    let render: { cancel: () => void } | null = null;
    let text: InstanceType<Pdfjs["TextLayer"]> | null = null;
    (async () => {
      const page = await file.getPage(number);
      const viewport = page.getViewport({ scale });
      const ratio = window.devicePixelRatio || 1;
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width * ratio);
      canvas.height = Math.floor(viewport.height * ratio);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      const task = page.render({ canvas, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] });
      render = task;
      await task.promise;
      if (cancelled) return;
      const layer = document.createElement("div");
      layer.className = "textLayer";
      text = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: layer, viewport });
      await text.render();
      if (cancelled) return;
      box.current?.replaceChildren(canvas, layer);
      if (passage !== undefined) {
        const hits = passage ? findPassage(text.textContentItemsStr, passage) : [];
        hits.forEach((i) => text!.textDivs[i]?.classList.add("passage-highlight"));
        // Scroll to the highest span, not the first in text order: page footers often come first.
        const top = hits
          .map((i) => text!.textDivs[i])
          .filter(Boolean)
          .sort((a, b) => a.offsetTop - b.offsetTop)[0];
        onSearched(hits.length > 0, (top as HTMLElement | undefined) ?? null);
      }
    })().catch((e) => {
      if (!cancelled && (e as Error).name !== "RenderingCancelledException") console.error(e);
    });
    return () => {
      cancelled = true;
      render?.cancel();
      text?.cancel();
    };
  }, [near, file, number, scale, passage, pdfjs, onSearched]);

  return (
    <div
      id={`page-${number}`}
      ref={box}
      className="relative shrink-0 overflow-hidden rounded-sm bg-white shadow-sm"
      style={
        {
          width,
          height: size.height * scale,
          "--scale-factor": scale,
          "--total-scale-factor": scale,
        } as React.CSSProperties
      }
      aria-label={`Page ${number}`}
    />
  );
}
