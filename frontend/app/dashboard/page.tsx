"use client";

import { AlertCircle, ArrowRight, Database, FileText, Layers, Library, MessageSquare, Upload } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ModelStatus } from "@/components/model-status";
import { EmptyState, PageHeader, Spinner, StatusBadge } from "@/components/ui";
import { api, formatBytes, timeAgo, type Health, type Stats } from "@/lib/api";

export default function DashboardPage() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const load = () =>
      Promise.all([api.stats(), api.health()])
        .then(([s, h]) => {
          setStats(s);
          setHealth(h);
          setOffline(false);
        })
        .catch(() => setOffline(true));
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);

  const tiles = stats
    ? [
        { label: "Knowledge bases", value: stats.knowledge_bases, icon: Library },
        { label: "Documents", value: stats.documents, icon: FileText, hint: formatBytes(stats.storage_bytes) },
        { label: "Indexed chunks", value: stats.chunks, icon: Layers },
        { label: "Questions asked", value: stats.questions, icon: MessageSquare, hint: `${stats.conversations} chats` },
      ]
    : [];

  return (
    <div className="mx-auto max-w-6xl px-8 py-10">
      <PageHeader
        title="Dashboard"
        description={
          health?.provider === "gemini"
            ? "Answers by Google Gemini. Your files and search index are stored on this computer."
            : "Your private document assistant. Everything runs on this computer."
        }
        actions={
          <>
            <Link href="/knowledge" className="btn btn-secondary">
              <Upload className="size-4" /> Upload documents
            </Link>
            <Link href="/chat" className="btn btn-primary">
              <MessageSquare className="size-4" /> Ask a question
            </Link>
          </>
        }
      />

      {!stats && !offline && (
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      )}

      {offline && !stats && (
        <div className="max-w-xl">
          <ModelStatus health={null} offline />
        </div>
      )}

      {stats && (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {tiles.map(({ label, value, icon: Icon, hint }) => (
              <div key={label} className="card p-5">
                <div className="flex items-center justify-between text-slate-500">
                  <span className="text-sm">{label}</span>
                  <Icon className="size-4" />
                </div>
                <div className="mt-3 text-3xl font-semibold tracking-tight text-slate-900">{value.toLocaleString()}</div>
                {hint && <div className="mt-1 text-xs text-slate-500">{hint}</div>}
              </div>
            ))}
          </div>

          <div className="mt-6 grid gap-6 lg:grid-cols-3">
            <div className="space-y-6 lg:col-span-2">
              <section className="card">
                <header className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
                  <h2 className="text-sm font-semibold text-slate-900">Recent documents</h2>
                  <IndexingSummary stats={stats} />
                </header>
                {stats.recent_documents.length === 0 ? (
                  <div className="p-5">
                    <EmptyState icon={<Database className="size-5" />} title="No documents yet">
                      Create a knowledge base and upload PDF, DOCX or TXT files to get started.
                    </EmptyState>
                  </div>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {stats.recent_documents.map((d) => (
                      <li key={d.id}>
                        <Link
                          href={`/knowledge/${d.knowledge_base_id}`}
                          className="flex items-center gap-3 px-5 py-3 hover:bg-slate-50"
                        >
                          <FileText className="size-4 shrink-0 text-slate-400" />
                          <span className="flex-1 truncate text-sm text-slate-800">{d.filename}</span>
                          <span className="text-xs text-slate-400">{timeAgo(d.updated_at)}</span>
                          <StatusBadge status={d.status} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="card">
                <header className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
                  <h2 className="text-sm font-semibold text-slate-900">Recent conversations</h2>
                  <Link href="/chat" className="text-xs font-medium text-brand-600 hover:text-brand-700">
                    Open chat
                  </Link>
                </header>
                {stats.recent_conversations.length === 0 ? (
                  <p className="px-5 py-6 text-sm text-slate-500">No conversations yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {stats.recent_conversations.map((c) => (
                      <li key={c.id}>
                        <Link href={`/chat?c=${c.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-slate-50">
                          <MessageSquare className="size-4 shrink-0 text-slate-400" />
                          <span className="flex-1 truncate text-sm text-slate-800">{c.title}</span>
                          <span className="text-xs text-slate-400">{timeAgo(c.updated_at)}</span>
                          <ArrowRight className="size-3.5 text-slate-300" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            <div className="space-y-6">
              <ModelStatus health={health} offline={offline} />
              <div className="card p-5">
                <h2 className="text-sm font-semibold text-slate-900">How it works</h2>
                <ol className="mt-3 space-y-2.5 text-sm text-slate-600">
                  {[
                    "Upload documents into a knowledge base.",
                    "CortexAI extracts, chunks and indexes them.",
                    "Ask questions. Answers cite the exact passages used.",
                  ].map((step, i) => (
                    <li key={step} className="flex gap-3">
                      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">
                        {i + 1}
                      </span>
                      {step}
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function IndexingSummary({ stats }: { stats: Stats }) {
  const { indexed, processing, pending, failed } = stats.documents_by_status;
  return (
    <div className="flex items-center gap-3 text-xs text-slate-500">
      <span>{indexed} indexed</span>
      {processing + pending > 0 && <span className="text-amber-600">{processing + pending} in progress</span>}
      {failed > 0 && (
        <span className="flex items-center gap-1 text-rose-600">
          <AlertCircle className="size-3.5" />
          {failed} failed
        </span>
      )}
    </div>
  );
}
