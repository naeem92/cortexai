"use client";

import { FileText, Library, Plus, X } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";
import { EmptyState, ErrorBanner, PageHeader, Spinner } from "@/components/ui";
import { api, timeAgo, type KnowledgeBase } from "@/lib/api";

export default function KnowledgePage() {
  const [kbs, setKbs] = useState<KnowledgeBase[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = () => api.knowledgeBases().then(setKbs).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  return (
    <div className="mx-auto max-w-6xl px-8 py-10">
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
          onCreated={() => {
            setCreating(false);
            load();
          }}
        />
      )}

      {kbs === null && !error && (
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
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
        {kbs?.map((kb) => (
          <Link
            key={kb.id}
            href={`/knowledge/${kb.id}`}
            className="card group p-5 transition hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-md"
          >
            <div className="flex items-start justify-between">
              <div className="rounded-lg bg-brand-50 p-2 text-brand-600">
                <Library className="size-5" />
              </div>
              {kb.document_count > kb.indexed_count && (
                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
                  {kb.document_count - kb.indexed_count} not indexed
                </span>
              )}
            </div>
            <h3 className="mt-4 font-semibold text-slate-900 group-hover:text-brand-700">{kb.name}</h3>
            <p className="mt-1 line-clamp-2 min-h-10 text-sm text-slate-500">{kb.description || "No description"}</p>
            <div className="mt-4 flex items-center gap-4 border-t border-slate-100 pt-3 text-xs text-slate-500">
              <span className="flex items-center gap-1">
                <FileText className="size-3.5" />
                {kb.indexed_count}/{kb.document_count} indexed
              </span>
              <span className="ml-auto">{kb.last_updated ? `Updated ${timeAgo(kb.last_updated)}` : "Empty"}</span>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}

function CreateForm({ onCancel, onCreated }: { onCancel: () => void; onCreated: () => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.createKnowledgeBase(name, description);
      onCreated();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="card mb-6 p-5">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-slate-900">New knowledge base</h2>
        <button type="button" onClick={onCancel} className="btn btn-ghost p-1" aria-label="Cancel">
          <X className="size-4" />
        </button>
      </div>
      {error && <ErrorBanner message={error} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-medium text-slate-700">
          Name
          <input
            autoFocus
            required
            maxLength={120}
            className="input mt-1.5"
            placeholder="e.g. HR policies"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="text-sm font-medium text-slate-700">
          Description <span className="font-normal text-slate-400">(optional)</span>
          <input
            className="input mt-1.5"
            placeholder="What's inside?"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn btn-primary" disabled={busy || !name.trim()}>
          {busy ? "Creating…" : "Create"}
        </button>
      </div>
    </form>
  );
}
