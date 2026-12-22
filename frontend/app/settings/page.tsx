"use client";

import { Check, RotateCw } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { ModelStatus } from "@/components/model-status";
import { ErrorBanner, Loading, PageHeader, Skeleton, Spinner, useConfirm } from "@/components/ui";
import { api, type Health, type Settings } from "@/lib/api";

export default function SettingsPage() {
  const [confirmDialog, ask] = useConfirm();
  const [form, setForm] = useState<Settings | null>(null);
  const [savedEmbed, setSavedEmbed] = useState("");
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [healthFailed, setHealthFailed] = useState(false); // hide the status card instead of loading forever

  useEffect(() => {
    api
      .settings()
      .then((s) => {
        setForm(s);
        setSavedEmbed(s.embed_model);
      })
      .catch((e) => setError(e.message));
    api.health().then(setHealth).catch(() => setHealthFailed(true));
  }, []);

  if (!form) {
    return (
      <div className="page max-w-3xl">
        <PageHeader title="Settings" description="AI models and retrieval behaviour." />
        {error ? <ErrorBanner message={error} /> : <SettingsSkeleton />}
      </div>
    );
  }

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => setForm({ ...form, [key]: value });
  const installed = health?.runtime.models ?? [];

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await api.saveSettings(form);
      const embedChanged = saved.embed_model !== savedEmbed;
      setForm(saved);
      setSavedEmbed(saved.embed_model);
      setNotice(embedChanged ? "Saved. The embedding model changed, so re-index your documents below." : "Settings saved.");
      api.health().then(setHealth).catch(() => {});
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function reindexAll() {
    const ok = await ask({
      title: "Re-index every document?",
      confirmLabel: "Re-index all",
      danger: false,
      message: (
        <p>
          Every document will be split and embedded again with the current settings. This can take a while on large
          collections, and documents may briefly show as Indexing.
        </p>
      ),
    });
    if (!ok) return;
    setReindexing(true);
    try {
      const { queued } = await api.reindexAll();
      setNotice(`${queued} documents queued for re-indexing.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setReindexing(false);
    }
  }

  return (
    <div className="page max-w-3xl">
      {confirmDialog}
      <PageHeader title="Settings" description="AI models and retrieval behaviour." />
      {error && <ErrorBanner message={error} onClose={() => setError(null)} />}
      {notice && (
        <div
          role="status"
          className="mb-6 flex animate-fade-in items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
        >
          <Check className="size-4" />
          {notice}
        </div>
      )}

      {!healthFailed && (
        <div className="mb-6">
          <ModelStatus health={health} offline={false} />
        </div>
      )}

      <form onSubmit={save} className="card divide-y divide-slate-100">
        <Section
          title={form.provider === "gemini" ? "Models · Google Gemini" : "Models · Ollama"}
          hint={
            form.provider === "gemini"
              ? "Any Gemini model ID available to your API key. The provider is set by LLM_PROVIDER in backend/.env."
              : "Any model installed in Ollama. Pull new ones with `ollama pull <name>`."
          }
        >
          <Field label="Chat model" help="Generates answers. Larger models answer better but run slower.">
            <input
              className="input font-mono"
              list="ollama-models"
              value={form.chat_model}
              onChange={(e) => set("chat_model", e.target.value)}
              required
            />
          </Field>
          <Field label="Embedding model" help="Turns text into vectors. Changing it requires re-indexing all documents.">
            <input
              className="input font-mono"
              list="ollama-models"
              value={form.embed_model}
              onChange={(e) => set("embed_model", e.target.value)}
              required
            />
          </Field>
          <datalist id="ollama-models">
            {installed.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </Section>

        <Section title="Retrieval" hint="Tune these against real questions about your documents.">
          <Field label={`Passages per answer: ${form.top_k}`} help="How many chunks are retrieved and given to the model.">
            <input
              type="range"
              min={1}
              max={12}
              value={form.top_k}
              onChange={(e) => set("top_k", Number(e.target.value))}
              className="w-full accent-brand-600"
            />
          </Field>
          <Field
            label={`Relevance cut-off: ${form.max_distance.toFixed(2)}`}
            help="Passages less similar than this are ignored. Lower is stricter: more “not found” answers, fewer off-topic sources."
          >
            <input
              type="range"
              min={0.2}
              max={1.2}
              step={0.05}
              value={form.max_distance}
              onChange={(e) => set("max_distance", Number(e.target.value))}
              className="w-full accent-brand-600"
            />
          </Field>
        </Section>

        <div className="flex justify-end px-4 py-4 sm:px-6">
          <button className="btn btn-primary" disabled={busy}>
            {busy && <Spinner className="size-4 text-white/80" />}
            {busy ? "Saving…" : "Save settings"}
          </button>
        </div>
      </form>

      <div className="card mt-6 divide-y divide-slate-100">
        <Section
          title="Storage"
          hint={
            form.provider === "gemini"
              ? "Text from your documents and questions is sent to Google Gemini to create embeddings and answers."
              : "All data stays on this computer."
          }
        >
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm">
            <dt className="text-slate-500">Data folder</dt>
            <dd className="truncate font-mono text-xs text-slate-700">{form.data_dir}</dd>
            <dt className="text-slate-500">AI provider</dt>
            <dd className="font-mono text-xs text-slate-700">
              {form.provider === "gemini" ? "Google Gemini API" : form.ollama_base_url}
            </dd>
            <dt className="text-slate-500">Max upload</dt>
            <dd className="text-slate-700">{form.max_upload_mb} MB per file</dd>
          </dl>
        </Section>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <p className="text-sm text-slate-500">Rebuild the search index for every document.</p>
          <button className="btn btn-secondary" onClick={reindexAll} disabled={reindexing}>
            {reindexing ? <Spinner className="size-4 text-brand-500" /> : <RotateCw className="size-4" />}
            {reindexing ? "Re-indexing…" : "Re-index all"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section className="px-4 py-5 sm:px-6">
      <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
      <p className="mb-4 text-xs text-slate-500">{hint}</p>
      <div className="space-y-5">{children}</div>
    </section>
  );
}

function Field({ label, help, children }: { label: string; help: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-slate-700">{label}</span>
      <div className="mt-1.5">{children}</div>
      <span className="mt-1 block text-xs text-slate-500">{help}</span>
    </label>
  );
}

function SettingsSkeleton() {
  return (
    <Loading label="Loading settings" className="space-y-6">
      <div className="card space-y-3 p-5">
        <Skeleton className="h-4 w-20" />
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex justify-between">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-28" />
          </div>
        ))}
      </div>
      <div className="card divide-y divide-slate-100">
        {[0, 1].map((section) => (
          <div key={section} className="space-y-5 px-4 py-5 sm:px-6">
            <div className="space-y-1.5">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3 w-72 max-w-full" />
            </div>
            {[0, 1].map((field) => (
              <div key={field} className="space-y-2">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-9 w-full rounded-lg" />
                <Skeleton className="h-3 w-64 max-w-full" />
              </div>
            ))}
          </div>
        ))}
        <div className="flex justify-end px-6 py-4">
          <Skeleton className="h-9 w-32 rounded-lg" />
        </div>
      </div>
    </Loading>
  );
}
