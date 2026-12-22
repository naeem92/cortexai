"use client";

import { CheckCircle2, Inbox, KeyRound, Plug, Unplug, XCircle } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { EmptyState, ErrorBanner, Loading, PageHeader, PasswordInput, Skeleton, Spinner, useConfirm } from "@/components/ui";
import {
  api,
  timeAgo,
  type AgentConnection,
  type KnowledgeBase,
  type WaConversation,
  type WaConversationDetail,
} from "@/lib/api";
import { Bubble } from "./bubble";

const REFRESH_MS = 10_000; // new messages arrive with the server's 30-second poll

/** A user's own WhatsApp agent: connect it with the Agent API Key, then see its chats. */
export function MyWhatsApp() {
  const [confirmDialog, ask] = useConfirm();
  const [conn, setConn] = useState<AgentConnection | null>(null);
  const [kbs, setKbs] = useState<KnowledgeBase[] | null>(null);
  const [convs, setConvs] = useState<WaConversation[] | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState<"connect" | "disconnect" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(() => {
    api.myWhatsapp
      .status()
      .then(setConn)
      .catch((e) => setError(e.message));
    api.myWhatsapp
      .conversations()
      .then(setConvs)
      .catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
    api
      .knowledgeBases()
      .then(setKbs)
      .catch(() => setKbs([]));
    const t = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(t);
  }, [refresh]);

  async function connect(e: FormEvent) {
    e.preventDefault();
    if (!key.trim()) return setError("Paste your Agent API Key first.");
    setBusy("connect");
    setError(null);
    setNotice(null);
    try {
      const updating = conn?.status !== "disconnected";
      setConn(await api.myWhatsapp.connect(key.trim()));
      setKey("");
      setNotice(
        updating ? "Key updated. Your agent is connected." : "Connected. Send your agent a message on WhatsApp to try it.",
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function disconnect() {
    const ok = await ask({
      title: "Disconnect your WhatsApp agent?",
      confirmLabel: "Disconnect",
      message: (
        <p>
          Your agent stops answering on WhatsApp and the saved key is deleted. Your chats stay here. You can connect again any
          time with the same or a new key.
        </p>
      ),
    });
    if (!ok) return;
    setBusy("disconnect");
    setError(null);
    setNotice(null);
    try {
      await api.myWhatsapp.disconnect();
      setConn({ status: "disconnected", key_hint: null, error: null, connected_at: null, last_poll_at: null });
      setNotice("Disconnected. The key was deleted.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const indexed = kbs?.reduce((n, kb) => n + kb.indexed_count, 0) ?? 0;
  const connected = conn && conn.status !== "disconnected";

  return (
    <div className="page">
      {confirmDialog}
      <PageHeader
        title="WhatsApp Assistant"
        description="Ask about your documents from WhatsApp. Your agent answers from your knowledge bases, with sources."
      />
      {error && <ErrorBanner message={error} onClose={() => setError(null)} />}
      {notice && (
        <div
          role="status"
          className="mb-6 flex animate-fade-in items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
        >
          <CheckCircle2 className="size-4" />
          {notice}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <div className="space-y-6">
          <section className="card p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-neutral-900">Connection</h2>
              {conn ? <StatusPill conn={conn} /> : <Skeleton className="h-6 w-24 rounded-full" />}
            </div>
            {conn && connected && (
              <p className="mt-2 text-xs text-neutral-500">
                Key ending in <span className="font-mono text-neutral-700">…{conn.key_hint}</span>
                {conn.last_poll_at ? ` · checked ${timeAgo(conn.last_poll_at)}` : " · waiting for the first check"}
              </p>
            )}
            {conn?.status === "error" && conn.error && (
              <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {conn.error}
              </p>
            )}

            <form onSubmit={connect} noValidate className="mt-4 space-y-3">
              <label className="block">
                <span className="text-sm font-medium text-neutral-700">{connected ? "New Agent API Key" : "Agent API Key"}</span>
                <div className="mt-1.5">
                  <PasswordInput
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                    placeholder="Paste your key"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </div>
              </label>
              <div className="flex flex-wrap gap-2">
                <button type="submit" className="btn btn-primary" disabled={busy !== null || !key.trim()}>
                  {busy === "connect" ? <Spinner className="size-4 text-white/80" /> : <Plug className="size-4" />}
                  {busy === "connect" ? "Checking key…" : connected ? "Update key" : "Connect Agent"}
                </button>
                {connected && (
                  <button type="button" className="btn btn-secondary" onClick={disconnect} disabled={busy !== null}>
                    {busy === "disconnect" ? <Spinner className="size-4" /> : <Unplug className="size-4" />}
                    Disconnect
                  </button>
                )}
              </div>
              <p className="text-xs text-neutral-500">
                The key is checked with WhatsApp, then stored encrypted. It is never shown again.
              </p>
            </form>
          </section>

          <section className="card p-5 text-sm text-neutral-600">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
              <KeyRound className="size-4 text-brand-600" />
              Where to find your key
            </h2>
            <ol className="mt-3 list-decimal space-y-1.5 pl-5">
              <li>In WhatsApp, open Settings › Agents › Create an agent.</li>
              <li>Open the agent&apos;s chat, then Chat info › API key.</li>
              <li>Copy the key and paste it above.</li>
            </ol>
            <p className="mt-3 text-xs text-neutral-500">
              WhatsApp agents only chat with the person who created them, so this is your private assistant. New messages are
              picked up about every 30 seconds.
            </p>
            {kbs && (
              <p className="mt-3 text-xs text-neutral-500">
                {indexed > 0 ? (
                  `Your agent searches all ${kbs.length} of your knowledge bases (${indexed} indexed documents). New uploads are included once indexed.`
                ) : (
                  <>
                    You have no indexed documents yet.{" "}
                    <Link href="/knowledge" className="font-medium text-brand-600 hover:underline">
                      Upload some
                    </Link>{" "}
                    so your agent has something to answer from.
                  </>
                )}
              </p>
            )}
          </section>
        </div>

        <Chats convs={convs} />
      </div>
    </div>
  );
}

function StatusPill({ conn }: { conn: AgentConnection }) {
  const look = {
    connected: { label: "Connected", tone: "bg-emerald-50 text-emerald-700 ring-emerald-200", icon: CheckCircle2 },
    disconnected: { label: "Disconnected", tone: "bg-neutral-100 text-neutral-600 ring-neutral-200", icon: Unplug },
    error: { label: "Error", tone: "bg-rose-50 text-rose-700 ring-rose-200", icon: XCircle },
  }[conn.status];
  const Icon = look.icon;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ${look.tone}`}>
      <Icon className="size-3.5" aria-hidden="true" />
      {look.label}
    </span>
  );
}

function Chats({ convs }: { convs: WaConversation[] | null }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<WaConversationDetail | null>(null);
  const open = selected ?? convs?.[0]?.id ?? null;
  const latest = convs?.find((c) => c.id === open)?.updated_at;

  useEffect(() => {
    if (!open) return;
    api.myWhatsapp
      .conversation(open)
      .then(setDetail)
      .catch(() => setDetail(null));
  }, [open, latest]); // reload the open chat when a new message arrives

  if (!convs)
    return (
      <Loading label="Loading chats" className="card space-y-3 p-5">
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-24 w-full" />
      </Loading>
    );
  if (convs.length === 0)
    return (
      <EmptyState icon={<Inbox className="size-5" />} title="No WhatsApp chats yet">
        Once your agent is connected, message it on WhatsApp. Your chats with it appear here.
      </EmptyState>
    );
  return (
    <section className="card flex min-h-[28rem] flex-col overflow-hidden md:flex-row">
      {convs.length > 1 && (
        <ul className="max-h-48 divide-y divide-neutral-100 overflow-y-auto border-b border-neutral-100 md:max-h-none md:w-56 md:border-r md:border-b-0">
          {convs.map((c) => (
            <li key={c.id}>
              <button
                onClick={() => setSelected(c.id)}
                aria-current={c.id === open ? "true" : undefined}
                className={`w-full px-4 py-3 text-left transition-colors ${c.id === open ? "bg-brand-50" : "hover:bg-neutral-50"}`}
              >
                <span className="block truncate text-sm font-medium text-neutral-900">{c.contact_name || "WhatsApp chat"}</span>
                <span className="block truncate text-xs text-neutral-500">{c.last_message}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="border-b border-neutral-100 px-5 py-3 text-sm font-semibold text-neutral-900">
          {detail?.contact_name || "WhatsApp chat"}
        </header>
        <div className="flex-1 space-y-3 overflow-y-auto bg-[#efeae2]/40 p-4 sm:p-5">
          {!detail || detail.id !== open ? (
            <div className="flex items-center gap-2 text-sm text-neutral-500">
              <Spinner className="size-4 text-neutral-400" /> Loading chat…
            </div>
          ) : (
            detail.messages.map((m) => (
              <Bubble
                key={m.id}
                role={m.role}
                text={m.content}
                kind={m.kind}
                time={timeAgo(m.created_at)}
                status={m.status}
                sources={m.sources}
              />
            ))
          )}
        </div>
      </div>
    </section>
  );
}
