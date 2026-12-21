"use client";

import { Check, RotateCw } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { ModelStatus } from "@/components/model-status";
import { ErrorBanner, PageHeader, Spinner } from "@/components/ui";
import { api, type Health, type Settings } from "@/lib/api";

export default function SettingsPage() {
  const [form, setForm] = useState<Settings | null>(null);
  const [savedEmbed, setSavedEmbed] = useState("");
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .settings()
      .then((s) => {
        setForm(s);
        setSavedEmbed(s.embed_model);
      })
      .catch((e) => setError(e.message));
    api.health().then(setHealth).catch(() => {});
  }, []);

  if (!form) {
    return (
      <div className="mx-auto max-w-3xl px-8 py-10">
        {error ? <ErrorBanner message={error} /> : <Spinner />}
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
    if (!confirm("Re-index every document? This can take a while on large collections.")) return;
    try {
      const { queued } = await api.reindexAll();
      setNotice(`${queued} documents queued for re-indexing.`);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-8 py-10">
      <PageHeader title="Settings" description="Local models and retrieval behaviour." />
      {error && <ErrorBanner message={error} onClose={() => setError(null)} />}
      {notice && (
        <div className="mb-6 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <Check className="size-4" />
          {notice}
        </div>
      )}

      <div className="mb-6">
        <ModelStatus health={health} offline={false} />
      </div>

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

        <div className="flex justify-end px-6 py-4">
          <button className="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : "Save settings"}
          </button>
        </div>
      </form>

      <div className="card mt-6 divide-y divide-slate-100">
        <Section
          title="Storage"
          hint={
            form.provider === "gemini"
              ? "Files, database and vectors stay on this computer. Text is sent to Google Gemini for embeddings and answers."
              : "All data stays on this computer."
          }
        >
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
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
        <div className="flex items-center justify-between gap-4 px-6 py-4">
          <p className="text-sm text-slate-500">Rebuild the search index for every document.</p>
          <button className="btn btn-secondary" onClick={reindexAll}>
            <RotateCw className="size-4" /> Re-index all
          </button>
        </div>
      </div>
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section className="px-6 py-5">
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
