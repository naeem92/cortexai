import { CheckCircle2, Terminal, XCircle } from "lucide-react";
import type { Health } from "@/lib/api";
import { Loading, Skeleton } from "@/components/ui";

/** Shows whether the AI provider and both models are available, with what to do about anything missing. */
export function ModelStatus({ health, offline }: { health: Health | null; offline: boolean }) {
  if (offline) {
    return (
      <SetupCard title="Backend is not running">
        <Cmd>cd backend && .venv/bin/uvicorn app.main:app --reload --port 8000</Cmd>
      </SetupCard>
    );
  }
  if (!health) {
    return (
      <Loading label="Checking AI status" className="card space-y-3 p-5">
        <Skeleton className="h-4 w-20" />
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center justify-between gap-3">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-28" />
          </div>
        ))}
      </Loading>
    );
  }
  const gemini = health.provider === "gemini";
  const rows = [
    {
      label: gemini ? "Gemini API" : "Ollama runtime",
      ok: health.runtime.reachable,
      detail: health.runtime.reachable ? (gemini ? "Connected" : "Running") : gemini ? "Not connected" : "Not reachable",
    },
    { label: "Chat model", ok: health.chat_model_ready, detail: health.chat_model },
    { label: "Embedding model", ok: health.embed_model_ready, detail: health.embed_model },
  ];
  const fixes = gemini
    ? []
    : ([
        !health.runtime.reachable && "ollama serve",
        health.runtime.reachable && !health.chat_model_ready && `ollama pull ${health.chat_model}`,
        health.runtime.reachable && !health.embed_model_ready && `ollama pull ${health.embed_model}`,
      ].filter(Boolean) as string[]);

  return (
    <div className="card animate-fade-in p-5">
      <h2 className="text-sm font-semibold text-slate-900">AI status</h2>
      <ul className="mt-3 space-y-2.5">
        {rows.map((r) => (
          <li key={r.label} className="flex items-center justify-between gap-3 text-sm">
            <span className="flex items-center gap-2 text-slate-600">
              {r.ok ? <CheckCircle2 className="size-4 text-emerald-500" /> : <XCircle className="size-4 text-rose-500" />}
              {r.label}
            </span>
            <span className="truncate font-mono text-xs text-slate-500">{r.detail}</span>
          </li>
        ))}
      </ul>
      {gemini && health.runtime.error && <p className="mt-4 text-xs text-rose-700">{health.runtime.error}</p>}
      {gemini && health.runtime.reachable && (!health.chat_model_ready || !health.embed_model_ready) && (
        <p className="mt-4 text-xs text-amber-700">This model isn&apos;t listed for your API key. Pick another in Settings.</p>
      )}
      {gemini && (
        <p className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500">
          Gemini mode: document text and questions are sent to Google to create embeddings and answers.
        </p>
      )}
      {fixes.length > 0 && (
        <div className="mt-4 space-y-1.5 border-t border-slate-100 pt-4">
          <p className="text-xs text-slate-500">Run in a terminal:</p>
          {fixes.map((f) => (
            <Cmd key={f}>{f}</Cmd>
          ))}
        </div>
      )}
    </div>
  );
}

function SetupCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="card border-amber-200 bg-amber-50/50 p-5">
      <h2 className="text-sm font-semibold text-amber-900">{title}</h2>
      <p className="mt-1 text-xs text-amber-800">Start it from the project folder:</p>
      <div className="mt-3">{children}</div>
    </div>
  );
}

function Cmd({ children }: { children: string }) {
  return (
    <code className="flex items-center gap-2 rounded-md bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100">
      <Terminal className="size-3.5 shrink-0 text-slate-400" />
      <span className="select-all">{children}</span>
    </code>
  );
}
