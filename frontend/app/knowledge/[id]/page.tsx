"use client";

import { ArrowLeft, ExternalLink, Eye, FileText, MessageSquare, RotateCw, Trash2 } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  Drawer,
  EmptyState,
  ErrorBanner,
  Loading,
  PageHeader,
  Skeleton,
  Spinner,
  StatusBadge,
  UploadFileButton,
  useConfirm,
} from "@/components/ui";
import { api, formatBytes, timeAgo, type Chunk, type Doc, type KnowledgeBase, documentLink } from "@/lib/api";


export default function KnowledgeBasePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [kb, setKb] = useState<KnowledgeBase | null>(null);
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [viewing, setViewing] = useState<Doc | null>(null);
  const [acting, setActing] = useState<Record<string, "reindex" | "delete">>({}); // row actions in flight
  const [deleting, setDeleting] = useState(false);

  const addError = (msg: string) => setErrors((e) => [...e, msg]);
  const [confirmDialog, ask] = useConfirm();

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

  async function act(docId: string, kind: "reindex" | "delete", fn: () => Promise<unknown>) {
    setActing((a) => ({ ...a, [docId]: kind }));
    try {
      await fn();
    } catch (e) {
      addError((e as Error).message);
    }
    await load();
    setActing((a) => {
      const rest = { ...a };
      delete rest[docId];
      return rest;
    });
  }

  async function deleteKb() {
    if (!kb) return;
    const ok = await ask({
      title: "Delete this knowledge base?",
      confirmLabel: "Delete knowledge base",
      message: (
        <>
          <p>
            <strong className="font-medium text-neutral-900">{kb.name}</strong>
            {kb.document_count > 0 &&
              ` and its ${kb.document_count === 1 ? "1 document" : `${kb.document_count} documents`}`}{" "}
            will be permanently deleted.
          </p>
          {kb.indexed_count > 0 && <p>Its indexed content will be removed from search, and chats will no longer cite it.</p>}
          <p className="font-medium text-rose-600">This can’t be undone.</p>
        </>
      ),
    });
    if (!ok) return;
    setDeleting(true);
    try {
      await api.deleteKnowledgeBase(id);
      router.push("/knowledge");
    } catch (e) {
      addError((e as Error).message);
      setDeleting(false);
    }
  }

  async function deleteDocument(d: Doc) {
    const ok = await ask({
      title: d.status === "indexed" ? "Delete this indexed document?" : "Delete this document?",
      confirmLabel: "Delete document",
      message: (
        <>
          <p>
            Are you sure you want to delete{" "}
            <strong className="font-medium break-words text-neutral-900">{d.filename}</strong>?
          </p>
          {d.status === "indexed" && (
            <p>
              It’s indexed, so its {d.chunk_count === 1 ? "1 passage" : `${d.chunk_count} passages`} will be removed
              from search and chats will no longer be able to cite it.
            </p>
          )}
          <p className="font-medium text-rose-600">This can’t be undone.</p>
        </>
      ),
    });
    if (ok) act(d.id, "delete", () => api.deleteDocument(d.id));
  }

  if (!kb) {
    return (
      <div className="page max-w-6xl">
        {errors.map((m, i) => (
          <ErrorBanner key={i} message={m} />
        ))}
        {!errors.length && (
          <Loading label="Loading knowledge base">
            <Skeleton className="mb-5 h-4 w-32" />
            <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
              <div className="space-y-2">
                <Skeleton className="h-7 w-56" />
                <Skeleton className="h-4 w-72 max-w-full" />
              </div>
              <div className="flex gap-2">
                <Skeleton className="h-9 w-24 rounded-lg" />
                <Skeleton className="h-9 w-36 rounded-lg" />
              </div>
            </div>
            <Skeleton className="mb-8 h-40 rounded-xl" />
            <DocRowsSkeleton />
          </Loading>
        )}
      </div>
    );
  }

  return (
    <div className="page max-w-6xl">
      {confirmDialog}
      <Link
        href="/knowledge"
        className="group mb-4 inline-flex items-center gap-1 text-sm text-neutral-500 transition-colors hover:text-neutral-800"
      >
        <ArrowLeft className="size-4 transition-transform group-hover:-translate-x-0.5" /> Knowledge bases
      </Link>
      <PageHeader
        title={kb.name}
        description={kb.description || `${kb.document_count} documents · ${kb.indexed_count} indexed`}
        actions={
          <>
            <button className="btn btn-danger" onClick={deleteKb} disabled={deleting}>
              {deleting ? <Spinner className="size-4 text-rose-500" /> : <Trash2 className="size-4" />}
              {deleting ? "Deleting…" : "Delete"}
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

      {docs === null ? (
        <DocRowsSkeleton />
      ) : docs.length === 0 ? (
        <EmptyState icon={<FileText className="size-5" />} title="No documents in this knowledge base">
          Upload a PDF, DOCX, TXT or Markdown file. It becomes searchable once its status is Indexed.
          <div className="mt-4">
            <UploadFileButton
              kbId={id}
              onUploaded={(results) => {
                results.forEach((r) => r.error && addError(`${r.file.name}: ${r.error}`));
                load();
              }}
            />
          </div>
        </EmptyState>
      ) : (
        <div className="card animate-fade-in overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-xs font-medium tracking-wide text-neutral-500 uppercase">
              <tr>
                <th className="px-5 py-3">Document</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-3 py-3 text-right">Size</th>
                <th className="px-3 py-3 text-right">Chunks</th>
                <th className="px-3 py-3">Updated</th>
                <th className="px-5 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {docs?.map((d) => (
                <tr key={d.id} className={`group transition-colors hover:bg-neutral-50/70 ${acting[d.id] === "delete" ? "opacity-50" : ""}`}>
                  <td className="max-w-xs px-5 py-3">
                    <div className="flex items-center gap-3">
                      <span className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-neutral-500 uppercase">
                        {d.file_type}
                      </span>
                      <span className="truncate font-medium text-neutral-800" title={d.filename}>
                        {d.filename}
                      </span>
                    </div>
                    {d.error && <p className="mt-1 text-xs text-rose-600">{d.error}</p>}
                  </td>
                  <td className="px-3 py-3">
                    <StatusBadge status={d.status} />
                  </td>
                  <td className="px-3 py-3 text-right text-neutral-500 tabular-nums">{formatBytes(d.file_size)}</td>
                  <td className="px-3 py-3 text-right text-neutral-500 tabular-nums">
                    {d.chunk_count}
                    {d.page_count > 0 && <span className="text-neutral-400"> · {d.page_count}p</span>}
                  </td>
                  <td className="px-3 py-3 text-neutral-500">{timeAgo(d.updated_at)}</td>
                  <td className="px-5 py-3">
                    <div className="flex justify-end gap-1">
                      <IconButton label="View extracted text" disabled={!d.chunk_count} onClick={() => setViewing(d)}>
                        <Eye className="size-4" />
                      </IconButton>
                      <a
                        {...documentLink(d.id, d.filename)}
                        className="btn btn-ghost p-1.5"
                        title="Open original"
                        aria-label="Open original"
                      >
                        <ExternalLink className="size-4" />
                      </a>
                      <IconButton
                        label={d.status === "failed" ? "Retry" : "Re-index"}
                        disabled={d.status === "processing" || d.status === "pending" || !!acting[d.id]}
                        onClick={() => act(d.id, "reindex", () => api.reindex(d.id))}
                      >
                        {acting[d.id] === "reindex" ? <Spinner className="size-4 text-brand-500" /> : <RotateCw className="size-4" />}
                      </IconButton>
                      <IconButton
                        label="Delete"
                        danger
                        disabled={!!acting[d.id]}
                        onClick={() => deleteDocument(d)}
                      >
                        {acting[d.id] === "delete" ? <Spinner className="size-4 text-rose-500" /> : <Trash2 className="size-4" />}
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
  }, [doc.id]);

  return (
    <Drawer open onClose={onClose} title={doc.filename} subtitle={`${doc.chunk_count} chunks as stored in the index`}>
      <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
        {!chunks && (
          <Loading label="Loading extracted text" className="space-y-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className="rounded-lg border border-neutral-200">
                <div className="flex gap-3 border-b border-neutral-100 bg-neutral-50 px-3 py-2">
                  <Skeleton className="h-3 w-16" />
                  <Skeleton className="h-3 w-12" />
                </div>
                <div className="space-y-2 p-3">
                  <Skeleton className="h-3.5 w-full" />
                  <Skeleton className="h-3.5 w-11/12" />
                  <Skeleton className="h-3.5 w-3/4" />
                </div>
              </div>
            ))}
          </Loading>
        )}
        {chunks?.map((c) => (
          <div key={c.id} className="animate-fade-in rounded-lg border border-neutral-200">
            <div className="flex gap-3 border-b border-neutral-100 bg-neutral-50 px-3 py-1.5 text-xs text-neutral-500">
              <span>Chunk {c.chunk_index + 1}</span>
              {c.page_number && <span>Page {c.page_number}</span>}
              <span className="ml-auto">{c.content.length} chars</span>
            </div>
            <p className="px-3 py-2 text-sm leading-6 whitespace-pre-wrap text-neutral-700">{c.content}</p>
          </div>
        ))}
      </div>
    </Drawer>
  );
}

function DocRowsSkeleton() {
  return (
    <Loading label="Loading documents" className="card overflow-hidden">
      <div className="border-b border-neutral-200 bg-neutral-50 px-5 py-3">
        <Skeleton className="h-3 w-24" />
      </div>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex items-center gap-4 border-b border-neutral-100 px-5 py-3.5 last:border-0">
          <Skeleton className="h-4 w-8" />
          <Skeleton className="h-4 flex-1" />
          <Skeleton className="h-5 w-20 rounded-full" />
          <Skeleton className="hidden h-4 w-14 sm:block" />
          <Skeleton className="hidden h-4 w-24 sm:block" />
        </div>
      ))}
    </Loading>
  );
}
