"use client";

import { ArrowLeft, ExternalLink, Eye, FileText, MessageSquare, RotateCw, Trash2, UploadCloud, X } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { type DragEvent, useCallback, useEffect, useRef, useState } from "react";
import { EmptyState, ErrorBanner, PageHeader, Spinner, StatusBadge } from "@/components/ui";
import { api, formatBytes, timeAgo, type Chunk, type Doc, type KnowledgeBase } from "@/lib/api";

const ACCEPT = ".pdf,.docx,.txt,.md";

export default function KnowledgeBasePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [kb, setKb] = useState<KnowledgeBase | null>(null);
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [uploading, setUploading] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [viewing, setViewing] = useState<Doc | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const addError = (msg: string) => setErrors((e) => [...e, msg]);

  const load = useCallback(
    () =>
      Promise.all([api.knowledgeBase(id), api.documents(id)])
        .then(([k, d]) => {
          setKb(k);
          setDocs(d);
        })
        .catch((e) => addError(e.message)),
    [id],
  );

  useEffect(() => {
    load();
  }, [load]);

  // Poll while anything is still being indexed.
  const busy = docs?.some((d) => d.status === "pending" || d.status === "processing");
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [busy, load]);

  async function uploadFiles(files: FileList | File[]) {
    const list = Array.from(files);
    setUploading((n) => n + list.length);
    await Promise.all(
      list.map((f) =>
        api
          .upload(id, f)
          .catch((e) => addError(`${f.name}: ${e.message}`))
          .finally(() => setUploading((n) => n - 1)),
      ),
    );
    load();
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files.length) uploadFiles(e.dataTransfer.files);
  }

  async function act(fn: () => Promise<unknown>) {
    try {
      await fn();
    } catch (e) {
      addError((e as Error).message);
    }
    load();
  }

  async function deleteKb() {
    if (!kb || !confirm(`Delete “${kb.name}” and all ${kb.document_count} documents? This cannot be undone.`)) return;
    try {
      await api.deleteKnowledgeBase(id);
      router.push("/knowledge");
    } catch (e) {
      addError((e as Error).message);
    }
  }

  if (!kb) {
    return (
      <div className="mx-auto max-w-6xl px-8 py-10">
        {errors.map((m, i) => (
          <ErrorBanner key={i} message={m} />
        ))}
        {!errors.length && (
          <div className="flex justify-center py-20">
            <Spinner />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-8 py-10">
      <Link href="/knowledge" className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="size-4" /> Knowledge bases
      </Link>
      <PageHeader
        title={kb.name}
        description={kb.description || `${kb.document_count} documents · ${kb.indexed_count} indexed`}
        actions={
          <>
            <button className="btn btn-danger" onClick={deleteKb}>
              <Trash2 className="size-4" /> Delete
            </button>
            <Link href={`/chat?kb=${kb.id}`} className="btn btn-primary">
              <MessageSquare className="size-4" /> Chat with this
            </Link>
          </>
        }
      />

      {errors.map((m, i) => (
        <ErrorBanner key={i} message={m} onClose={() => setErrors((e) => e.filter((_, j) => j !== i))} />
      ))}

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        onClick={() => fileInput.current?.click()}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && fileInput.current?.click()}
        role="button"
        tabIndex={0}
        className={`mb-8 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition ${
          dragging ? "border-brand-500 bg-brand-50" : "border-slate-300 bg-white hover:border-brand-300 hover:bg-slate-50"
        }`}
      >
        <UploadCloud className={`size-8 ${dragging ? "text-brand-600" : "text-slate-400"}`} />
        <p className="mt-3 text-sm font-medium text-slate-800">
          {uploading > 0 ? `Uploading ${uploading} file${uploading > 1 ? "s" : ""}…` : "Drop files here or click to browse"}
        </p>
        <p className="mt-1 text-xs text-slate-500">PDF, DOCX, TXT or Markdown</p>
        <input
          ref={fileInput}
          type="file"
          multiple
          accept={ACCEPT}
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) uploadFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {docs?.length === 0 ? (
        <EmptyState icon={<FileText className="size-5" />} title="No documents in this knowledge base">
          Upload a file above. It will be searchable once its status is Indexed.
        </EmptyState>
      ) : (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium tracking-wide text-slate-500 uppercase">
              <tr>
                <th className="px-5 py-3">Document</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-3 py-3 text-right">Size</th>
                <th className="px-3 py-3 text-right">Chunks</th>
                <th className="px-3 py-3">Updated</th>
                <th className="px-5 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {docs?.map((d) => (
                <tr key={d.id} className="group hover:bg-slate-50/60">
                  <td className="max-w-xs px-5 py-3">
                    <div className="flex items-center gap-3">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-500 uppercase">
                        {d.file_type}
                      </span>
                      <span className="truncate font-medium text-slate-800" title={d.filename}>
                        {d.filename}
                      </span>
                    </div>
                    {d.error && <p className="mt-1 text-xs text-rose-600">{d.error}</p>}
                  </td>
                  <td className="px-3 py-3">
                    <StatusBadge status={d.status} />
                  </td>
                  <td className="px-3 py-3 text-right text-slate-500 tabular-nums">{formatBytes(d.file_size)}</td>
                  <td className="px-3 py-3 text-right text-slate-500 tabular-nums">
                    {d.chunk_count}
                    {d.page_count > 0 && <span className="text-slate-400"> · {d.page_count}p</span>}
                  </td>
                  <td className="px-3 py-3 text-slate-500">{timeAgo(d.updated_at)}</td>
                  <td className="px-5 py-3">
                    <div className="flex justify-end gap-1">
                      <IconButton label="View extracted text" disabled={!d.chunk_count} onClick={() => setViewing(d)}>
                        <Eye className="size-4" />
                      </IconButton>
                      <a
                        href={api.fileUrl(d.id)}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn-ghost p-1.5"
                        title="Open original"
                        aria-label="Open original"
                      >
                        <ExternalLink className="size-4" />
                      </a>
                      <IconButton
                        label={d.status === "failed" ? "Retry" : "Re-index"}
                        disabled={d.status === "processing" || d.status === "pending"}
                        onClick={() => act(() => api.reindex(d.id))}
                      >
                        <RotateCw className="size-4" />
                      </IconButton>
                      <IconButton
                        label="Delete"
                        danger
                        onClick={() => confirm(`Delete “${d.filename}”?`) && act(() => api.deleteDocument(d.id))}
                      >
                        <Trash2 className="size-4" />
                      </IconButton>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {viewing && <ChunkViewer doc={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  danger,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      className={`btn p-1.5 ${danger ? "btn-danger" : "btn-ghost"}`}
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
    >
      {children}
    </button>
  );
}

function ChunkViewer({ doc, onClose }: { doc: Doc; onClose: () => void }) {
  const [chunks, setChunks] = useState<Chunk[] | null>(null);
  useEffect(() => {
    api.chunks(doc.id).then(setChunks);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [doc.id, onClose]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={`Extracted text of ${doc.filename}`}
      >
        <header className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="min-w-0">
            <h2 className="truncate font-semibold text-slate-900">{doc.filename}</h2>
            <p className="text-xs text-slate-500">{doc.chunk_count} chunks as stored in the index</p>
          </div>
          <button className="btn btn-ghost p-1.5" onClick={onClose} aria-label="Close">
            <X className="size-5" />
          </button>
        </header>
        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          {!chunks && <Spinner />}
          {chunks?.map((c) => (
            <div key={c.id} className="rounded-lg border border-slate-200">
              <div className="flex gap-3 border-b border-slate-100 bg-slate-50 px-3 py-1.5 text-xs text-slate-500">
                <span>Chunk {c.chunk_index + 1}</span>
                {c.page_number && <span>Page {c.page_number}</span>}
                <span className="ml-auto">{c.content.length} chars</span>
              </div>
              <p className="px-3 py-2 text-sm whitespace-pre-wrap text-slate-700">{c.content}</p>
            </div>
          ))}
        </div>
      </aside>
    </div>
  );
}
