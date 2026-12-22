"use client";

import { CheckCircle2, FileText, Library, Plus, UploadCloud, X, XCircle } from "lucide-react";
import Link from "next/link";
import { type DragEvent, type FormEvent, useEffect, useRef, useState } from "react";
import {
  EmptyState,
  ErrorBanner,
  Loading,
  PageHeader,
  Skeleton,
  Spinner,
  UploadFileButton,
  type UploadResult,
} from "@/components/ui";
import { ACCEPT, api, formatBytes, timeAgo, type DocStatus, type KnowledgeBase } from "@/lib/api";

export default function KnowledgePage() {
  const [kbs, setKbs] = useState<KnowledgeBase[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = () => api.knowledgeBases().then(setKbs).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  return (
    <div className="page max-w-6xl">
      <PageHeader
        title="Knowledge bases"
        description="Group related documents, then choose which knowledge bases each chat can search."
        actions={
          <button className="btn btn-primary" onClick={() => setCreating(true)}>
            <Plus className="size-4" /> New knowledge base
          </button>
        }
      />
      {error && <ErrorBanner message={error} onClose={() => setError(null)} />}
      {creating && (
        <CreateForm
          onCancel={() => setCreating(false)}
          onProgress={load}
          onDone={() => {
            setCreating(false);
            load();
          }}
        />
      )}

      {kbs === null && !error && (
        <Loading label="Loading knowledge bases" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="card p-5">
              <Skeleton className="size-9 rounded-lg" />
              <Skeleton className="mt-4 h-5 w-2/3" />
              <Skeleton className="mt-2 h-3.5 w-full" />
              <Skeleton className="mt-1.5 h-3.5 w-4/5" />
              <div className="mt-4 flex justify-between border-t border-neutral-100 pt-3">
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-3 w-24" />
              </div>
            </div>
          ))}
        </Loading>
      )}
      {kbs?.length === 0 && !creating && (
        <EmptyState icon={<Library className="size-5" />} title="Create your first knowledge base">
          For example “HR policies” or “Product docs”.{" "}
          <button className="font-medium text-brand-600 hover:underline" onClick={() => setCreating(true)}>
            Create one
          </button>
        </EmptyState>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {kbs?.map((kb) => <KbCard key={kb.id} kb={kb} onChange={load} />)}
      </div>
    </div>
  );
}

/**
 * A knowledge base card. Files can be added at any time ("Upload File" when empty, "Add another file"
 * otherwise); each added file is listed with its own indexing status. Existing documents are untouched.
 */
function KbCard({ kb, onChange }: { kb: KnowledgeBase; onChange: () => void }) {
  // Files uploaded from this card, tracked until indexing finishes.
  const [tracked, setTracked] = useState<(FileState & { name: string; key: number })[]>([]);
  const nextKey = useRef(0);
  const indexing = tracked.some((t) => t.status === "pending" || t.status === "processing");

  function uploaded(results: UploadResult[]) {
    const added = results.map((r) => ({
      name: r.file.name,
      key: nextKey.current++,
      ...(r.doc
        ? { status: r.doc.status, docId: r.doc.id, error: r.doc.error }
        : { status: "failed" as const, error: r.error }),
    }));
    setTracked((prev) => [...prev, ...added]); // keep earlier rows: new files never replace old ones
    onChange();
  }

  useEffect(() => {
    if (!indexing) return;
    const t = setInterval(async () => {
      const docs = await api.documents(kb.id).catch(() => null);
      if (!docs) return;
      const byId = new Map(docs.map((d) => [d.id, d]));
      setTracked((prev) =>
        prev.map((s) => {
          const d = s.docId ? byId.get(s.docId) : undefined;
          return d ? { ...s, status: d.status, error: d.error } : s;
        }),
      );
      if (!docs.some((d) => d.status === "pending" || d.status === "processing")) onChange();
    }, 1500);
    return () => clearInterval(t);
  }, [indexing, kb.id, onChange]);

  const empty = kb.document_count === 0;
  return (
    <div className="card group relative animate-fade-in p-5 transition duration-200 hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-lg hover:shadow-brand-600/5">
      <div className="flex items-start justify-between">
        <div className="rounded-lg bg-brand-50 p-2 text-brand-600 transition-colors group-hover:bg-brand-100">
          <Library className="size-5" />
        </div>
        {kb.document_count > kb.indexed_count && !indexing && (
          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
            {kb.document_count - kb.indexed_count} not indexed
          </span>
        )}
      </div>
      <h3 className="mt-4 font-semibold text-neutral-900 group-hover:text-brand-700">
        {/* The link covers the whole card; the upload area sits above it. */}
        <Link href={`/knowledge/${kb.id}`} className="after:absolute after:inset-0 after:rounded-xl">
          {kb.name}
        </Link>
      </h3>
      <p className="mt-1 line-clamp-2 min-h-10 text-sm text-neutral-500">{kb.description || "No description"}</p>

      {tracked.length > 0 && (
        <ul className="relative z-10 mt-4 space-y-1.5 border-t border-neutral-100 pt-3" aria-live="polite">
          {tracked.map((t) => (
            <li key={t.key} className="flex animate-fade-in items-center gap-2 text-xs">
              <FileText className="size-3.5 shrink-0 text-neutral-400" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-neutral-700">{t.name}</p>
                {t.status === "failed" && t.error && <p className="text-rose-600">{t.error}</p>}
              </div>
              <FileStatus state={t} />
            </li>
          ))}
        </ul>
      )}

      {empty && !indexing ? (
        <div className={`relative z-10 flex justify-center ${tracked.length ? "mt-3" : "mt-4 border-t border-neutral-100 pt-3"}`}>
          <UploadFileButton kbId={kb.id} onUploaded={uploaded} />
        </div>
      ) : (
        <>
          <div className={`relative z-10 ${tracked.length ? "mt-2" : "mt-4 border-t border-neutral-100 pt-3"}`}>
            <UploadFileButton kbId={kb.id} onUploaded={uploaded} variant="link" />
          </div>
          <div className="mt-3 flex items-center gap-4 border-t border-neutral-100 pt-3 text-xs text-neutral-500">
            <span className="flex items-center gap-1">
              <FileText className="size-3.5" />
              {kb.indexed_count}/{kb.document_count} indexed
            </span>
            <span className="ml-auto">{kb.last_updated ? `Updated ${timeAgo(kb.last_updated)}` : "Empty"}</span>
          </div>
        </>
      )}
    </div>
  );
}

type FileState = { status: "uploading" | DocStatus; docId?: string; error?: string | null };
const fileKey = (f: File) => `${f.name}:${f.size}`;
const inFlight = (s: FileState) => s.status === "uploading" || s.status === "pending" || s.status === "processing";

function CreateForm({
  onCancel,
  onProgress,
  onDone,
}: {
  onCancel: () => void;
  /** The list should refresh: the knowledge base was created or its files finished indexing. */
  onProgress: () => void;
  onDone: () => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const [creating, setCreating] = useState(false);
  const [kbId, setKbId] = useState<string | null>(null); // set once the knowledge base exists
  const [progress, setProgress] = useState<Record<string, FileState>>({});
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const states = Object.values(progress);
  const uploading = states.some((s) => s.status === "uploading");
  const indexing = states.some((s) => s.status === "pending" || s.status === "processing");
  const locked = creating || kbId !== null; // fields can't change after Create
  const finished = kbId !== null && !states.some(inFlight);

  function addFiles(list: FileList) {
    // Copy now: a FileList is live and empties when the input is reset or the drop event ends.
    const picked = Array.from(list);
    setFiles((prev) => {
      const seen = new Set(prev.map(fileKey));
      return [...prev, ...picked.filter((f) => !seen.has(fileKey(f)))];
    });
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (!locked && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
  }

  const setFile = (key: string, s: FileState) => setProgress((p) => ({ ...p, [key]: s }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setCreating(true);
    let id: string;
    try {
      id = (await api.createKnowledgeBase(name, description)).id;
    } catch (err) {
      setError((err as Error).message);
      setCreating(false);
      return;
    }
    setProgress(Object.fromEntries(files.map((f) => [fileKey(f), { status: "uploading" } as FileState])));
    setKbId(id);
    setCreating(false);
    await Promise.all(
      files.map((f) =>
        api
          .upload(id, f)
          .then((d) => setFile(fileKey(f), { status: d.status, docId: d.id, error: d.error }))
          .catch((err) => setFile(fileKey(f), { status: "failed", error: (err as Error).message })),
      ),
    );
    onProgress();
  }

  // Poll the new documents until none is still being indexed.
  useEffect(() => {
    if (!kbId || !indexing) return;
    const t = setInterval(async () => {
      const docs = await api.documents(kbId).catch(() => null);
      if (!docs) return;
      const byId = new Map(docs.map((d) => [d.id, d]));
      setProgress((p) =>
        Object.fromEntries(
          Object.entries(p).map(([k, s]) => {
            const d = s.docId ? byId.get(s.docId) : undefined;
            return [k, d ? { ...s, status: d.status, error: d.error } : s];
          }),
        ),
      );
      if (!docs.some((d) => d.status === "pending" || d.status === "processing")) onProgress();
    }, 1500);
    return () => clearInterval(t);
  }, [kbId, indexing, onProgress]);

  const working = creating || (kbId !== null && !finished);
  const failedCount = states.filter((s) => s.status === "failed").length;

  return (
    <form onSubmit={submit} className="card mb-6 animate-fade-in p-5">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-neutral-900">New knowledge base</h2>
        <button
          type="button"
          onClick={kbId ? onDone : onCancel}
          disabled={working}
          className="btn btn-ghost p-1"
          aria-label="Close"
        >
          <X className="size-4" />
        </button>
      </div>
      {error && <ErrorBanner message={error} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-medium text-neutral-700">
          Name
          <input
            autoFocus
            required
            maxLength={120}
            readOnly={locked}
            className="input mt-1.5"
            placeholder="e.g. HR policies"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="text-sm font-medium text-neutral-700">
          Description <span className="font-normal text-neutral-400">(optional)</span>
          <input
            readOnly={locked}
            className="input mt-1.5"
            placeholder="What's inside?"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
      </div>

      <div className="mt-4 text-sm font-medium text-neutral-700">
        Documents <span className="font-normal text-neutral-400">(optional)</span>
      </div>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!locked) setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
        }}
        onDrop={onDrop}
        className={`mt-1.5 overflow-hidden rounded-lg transition duration-200 ${
          dragging
            ? "border-2 border-dashed border-brand-500 bg-brand-50"
            : files.length
              ? "border border-neutral-200 bg-white"
              : "border-2 border-dashed border-neutral-300 bg-white"
        }`}
      >
        {files.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-6 text-center">
            <button type="button" className="btn btn-secondary" onClick={() => fileInput.current?.click()} disabled={locked}>
              <UploadCloud className="size-4" /> Upload File
            </button>
            <p className="text-xs text-neutral-500">PDF, DOCX, TXT or Markdown. You can also drop files here.</p>
          </div>
        ) : (
          <>
            <ul className="divide-y divide-neutral-100" aria-live="polite">
              {files.map((f) => {
                const st = progress[fileKey(f)];
                return (
                  <li key={fileKey(f)} className="flex animate-fade-in items-center gap-2 px-3 py-2.5 text-sm">
                    <FileText className="size-4 shrink-0 text-neutral-400" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-neutral-700">{f.name}</p>
                      {st?.status === "failed" && st.error && <p className="text-xs text-rose-600">{st.error}</p>}
                    </div>
                    <span className="shrink-0 text-xs text-neutral-400">{formatBytes(f.size)}</span>
                    {st ? (
                      <FileStatus state={st} />
                    ) : (
                      <button
                        type="button"
                        disabled={locked}
                        onClick={() => setFiles((prev) => prev.filter((x) => x !== f))}
                        className="btn btn-ghost p-1"
                        aria-label={`Remove ${f.name}`}
                      >
                        <X className="size-3.5" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
            {!locked && (
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                className="flex w-full items-center gap-1.5 border-t border-neutral-100 px-3 py-2 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-50/60 hover:text-emerald-800"
              >
                <Plus className="size-3.5" /> Add another file
              </button>
            )}
          </>
        )}
        <input
          ref={fileInput}
          type="file"
          multiple
          accept={ACCEPT}
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) addFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      <div className="mt-4 flex items-center justify-end gap-2">
        {finished && failedCount > 0 && (
          <p className="mr-auto text-xs text-rose-600">
            {failedCount} of {files.length} file{files.length > 1 ? "s" : ""} failed.
          </p>
        )}
        {!kbId && (
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={creating}>
            Cancel
          </button>
        )}
        {finished ? (
          <button key="done" type="button" className="btn btn-primary" onClick={onDone}>
            Done
          </button>
        ) : (
          <button key="submit" className="btn btn-primary" disabled={working || !name.trim()}>
            {working && <Spinner className="size-4 text-white/80" />}
            {creating
              ? "Creating…"
              : uploading
                ? "Uploading…"
                : indexing
                  ? "Indexing…"
                  : files.length
                    ? `Create and upload ${files.length} file${files.length > 1 ? "s" : ""}`
                    : "Create"}
          </button>
        )}
      </div>
    </form>
  );
}

function FileStatus({ state }: { state: FileState }) {
  if (state.status === "indexed")
    return (
      <span className="flex w-24 shrink-0 animate-fade-in items-center justify-end gap-1 text-xs font-medium text-emerald-600">
        <CheckCircle2 className="size-3.5" /> Indexed
      </span>
    );
  if (state.status === "failed")
    return (
      <span className="flex w-24 shrink-0 animate-fade-in items-center justify-end gap-1 text-xs font-medium text-rose-600">
        <XCircle className="size-3.5" /> Failed
      </span>
    );
  return (
    <span className="flex w-24 shrink-0 items-center justify-end gap-1.5 text-xs text-neutral-500">
      <Spinner className="size-3.5 text-brand-500" />
      {state.status === "uploading" ? "Uploading…" : "Indexing…"}
    </span>
  );
}
