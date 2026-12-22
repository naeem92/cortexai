"use client";

import { AlertCircle, ArrowRight, Database, FileText, Layers, Library, MessageSquare, Upload } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ModelStatus } from "@/components/model-status";
import { EmptyState, Loading, PageHeader, Skeleton, StatusBadge } from "@/components/ui";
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
    <div className="page max-w-6xl">
      <PageHeader
        title="Dashboard"
        description={
          health?.provider === "ollama"
            ? "Your private document assistant. Everything runs on this computer."
            : health
              ? "Answers by Google Gemini, grounded in your own documents and cited to the source."
              : "Ask questions about your documents and get answers cited to the source."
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

      {!stats && !offline && <DashboardSkeleton />}

      {offline && !stats && (
        <div className="max-w-xl">
          <ModelStatus health={null} offline />
        </div>
      )}

      {stats && (
        <div className="animate-fade-in">
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {tiles.map(({ label, value, icon: Icon, hint }) => (
              <div key={label} className="card p-4 transition hover:shadow-md sm:p-5">
                <div className="flex items-center justify-between gap-2 text-slate-500">
                  <span className="truncate text-xs font-medium sm:text-sm">{label}</span>
                  <span className="rounded-md bg-brand-50 p-1.5 text-brand-600">
                    <Icon className="size-4" />
                  </span>
                </div>
                <div className="mt-3 text-2xl font-semibold tracking-tight text-slate-900 tabular-nums sm:text-3xl">
                  {value.toLocaleString()}
                </div>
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
                          className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-slate-50 sm:px-5"
                        >
                          <FileText className="size-4 shrink-0 text-slate-400" />
                          <span className="flex-1 truncate text-sm text-slate-800">{d.filename}</span>
                          <span className="hidden text-xs text-slate-400 sm:inline">{timeAgo(d.updated_at)}</span>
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
                        <Link href={`/chat?c=${c.id}`} className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-slate-50 sm:px-5">
                          <MessageSquare className="size-4 shrink-0 text-slate-400" />
                          <span className="flex-1 truncate text-sm text-slate-800">{c.title}</span>
                          <span className="hidden text-xs text-slate-400 sm:inline">{timeAgo(c.updated_at)}</span>
                          <ArrowRight className="size-3.5 text-slate-300 transition-transform group-hover:translate-x-0.5" />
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
        </div>
      )}
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <Loading label="Loading dashboard">
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="card p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="size-7" />
            </div>
            <Skeleton className="mt-4 h-8 w-16" />
            <Skeleton className="mt-2 h-3 w-12" />
          </div>
        ))}
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {[0, 1].map((card) => (
            <div key={card} className="card">
              <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
                <Skeleton className="h-4 w-36" />
                <Skeleton className="h-3 w-20" />
              </div>
              {[0, 1, 2].map((row) => (
                <div key={row} className="flex items-center gap-3 border-b border-slate-50 px-5 py-3.5 last:border-0">
                  <Skeleton className="size-4" />
                  <Skeleton className="h-4 flex-1" />
                  <Skeleton className="h-5 w-16 rounded-full" />
                </div>
              ))}
            </div>
          ))}
        </div>
        <div className="card space-y-3 p-5">
          <Skeleton className="h-4 w-20" />
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center justify-between">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-3 w-24" />
            </div>
          ))}
        </div>
      </div>
    </Loading>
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
