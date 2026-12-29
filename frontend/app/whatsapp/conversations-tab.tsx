"use client";

import { ArrowLeft, Bot, Inbox, Search, SendHorizontal, Trash2, UserRound } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { EmptyState, Loading, Skeleton, Spinner, useConfirm } from "@/components/ui";
import { api, timeAgo, type WaConversation, type WaConversationDetail, type WaStatus, type WhatsAppConfig } from "@/lib/api";
import { Bubble } from "./bubble";
import { isConnected, type GoTo } from "./shared";

const STATUS: Record<WaStatus, { label: string; tone: string }> = {
  ai: { label: "AI", tone: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  needs_human: { label: "Needs human", tone: "bg-amber-50 text-amber-800 ring-amber-200" },
  human: { label: "Human", tone: "bg-neutral-100 text-neutral-700 ring-neutral-300" },
};

/** What to call a chat: the WhatsApp profile name the agent received. */
const nameOf = (c: WaConversation) => c.contact_name || "WhatsApp chat";

const FILTERS: { id: "all" | WaStatus; label: string }[] = [
  { id: "all", label: "All" },
  { id: "needs_human", label: "Needs human" },
  { id: "human", label: "Human" },
  { id: "ai", label: "AI" },
];

export function ConversationsTab({
  convs,
  reload,
  onError,
  goTo,
  config,
}: {
  convs: WaConversation[] | null;
  reload: () => void;
  onError: (message: string) => void;
  goTo: GoTo;
  config: WhatsAppConfig;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | WaStatus>("all");
  const [query, setQuery] = useState("");

  if (convs === null)
    return (
      <Loading label="Loading conversations" className="card space-y-4 p-5">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex items-center gap-3">
            <Skeleton className="size-10 rounded-full" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-3.5 w-40" />
              <Skeleton className="h-3 w-3/4" />
            </div>
          </div>
        ))}
      </Loading>
    );

  if (convs.length === 0)
    return (
      <div className="card p-6">
        <EmptyState icon={<Inbox className="size-5" />} title="No WhatsApp conversations yet">
          {isConnected(config) ? (
            config.enabled ? (
              "Message your agent on WhatsApp to start one. Chats appear here after the next check (every 30 seconds once deployed)."
            ) : (
              <>
                The agent is paused.{" "}
                <button className="font-medium text-brand-700 hover:underline" onClick={() => goTo("agent")}>
                  Turn it on
                </button>{" "}
                to start answering.
              </>
            )
          ) : (
            <>
              <button className="font-medium text-brand-700 hover:underline" onClick={() => goTo("connection")}>
                Connect WhatsApp
              </button>{" "}
              first, or try the agent in the{" "}
              <button className="font-medium text-brand-700 hover:underline" onClick={() => goTo("test")}>
                Test tab
              </button>
              .
            </>
          )}
        </EmptyState>
      </div>
    );

  const q = query.trim().toLowerCase();
  const shown = convs.filter(
    (c) =>
      (filter === "all" || c.status === filter) &&
      (!q || (c.contact_name ?? "").toLowerCase().includes(q)),
  );

  return (
    <div className="card flex h-[calc(100dvh-15rem)] min-h-[28rem] overflow-hidden">
      <div
        className={`flex w-full flex-col border-neutral-100 md:w-80 md:shrink-0 md:border-r ${selected ? "hidden md:flex" : "flex"}`}
      >
        <div className="space-y-2 border-b border-neutral-100 p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-neutral-400" />
            <input
              className="input pl-9"
              placeholder="Search chats"
              aria-label="Search conversations"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="flex gap-1 overflow-x-auto">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                onClick={() => setFilter(f.id)}
                aria-pressed={filter === f.id}
                className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium transition ${
                  filter === f.id ? "bg-neutral-200 text-neutral-900 ring-1 ring-neutral-300 ring-inset" : "bg-neutral-100 text-neutral-600 hover:bg-neutral-200/70"
                }`}
              >
                {f.label}
                {f.id !== "all" && ` · ${convs.filter((c) => c.status === f.id).length}`}
              </button>
            ))}
          </div>
        </div>
        <ul className="flex-1 overflow-y-auto">
          {shown.length === 0 && <li className="p-6 text-center text-sm text-neutral-500">No conversations match.</li>}
          {shown.map((c) => (
            <li key={c.id}>
              <button
                onClick={() => setSelected(c.id)}
                aria-current={selected === c.id}
                className={`flex w-full items-start gap-3 border-b border-neutral-50 px-3 py-3 text-left transition-colors ${
                  selected === c.id ? "selected" : "hover:bg-neutral-50"
                }`}
              >
                <Avatar name={c.contact_name} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-neutral-900">{nameOf(c)}</span>
                    </span>
                    <span className="shrink-0 text-[11px] text-neutral-400">{timeAgo(c.updated_at)}</span>
                  </span>
                  <span className="mt-0.5 flex items-center gap-2">
                    <span className="flex-1 truncate text-xs text-neutral-500">
                      {c.last_role === "assistant" && "↪ "}
                      {c.last_message}
                    </span>
                    {c.status !== "ai" && <StatusBadge status={c.status} />}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div className={`min-w-0 flex-1 flex-col ${selected ? "flex" : "hidden md:flex"}`}>
        {selected ? (
          <Thread
            key={selected}
            id={selected}
            onBack={() => setSelected(null)}
            onChange={reload}
            onError={onError}
            onDeleted={() => (setSelected(null), reload())}
          />
        ) : (
          <div className="flex flex-1 items-center justify-center p-6 text-sm text-neutral-500">
            Select a conversation to read it.
          </div>
        )}
      </div>
    </div>
  );
}

function Thread({
  id,
  onBack,
  onChange,
  onError,
  onDeleted,
}: {
  id: string;
  onBack: () => void;
  onChange: () => void;
  onError: (message: string) => void;
  onDeleted: () => void;
}) {
  const [detail, setDetail] = useState<WaConversationDetail | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [busyStatus, setBusyStatus] = useState(false);
  const [confirmDialog, ask] = useConfirm();
  const bottom = useRef<HTMLDivElement>(null);

  const load = useCallback(
    () =>
      api.whatsapp
        .conversation(id)
        .then(setDetail)
        .catch((e: Error) => onError(e.message)),
    [id, onError],
  );
  useEffect(() => {
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [load]);
  const count = detail?.messages.length ?? 0;
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" }); // braces: newer browsers return a Promise here
  }, [count]);

  async function send() {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      setDetail(await api.whatsapp.reply(id, body));
      setText("");
      onChange();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  async function setStatus(status: WaStatus) {
    setBusyStatus(true);
    try {
      setDetail(await api.whatsapp.setStatus(id, status));
      onChange();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusyStatus(false);
    }
  }

  async function remove() {
    const yes = await ask({
      title: "Delete this conversation?",
      message: "Its messages are removed from DocsBrain. The contact keeps their copy in WhatsApp.",
      confirmLabel: "Delete conversation",
    });
    if (!yes) return;
    await api.deleteConversation(id).then(onDeleted, (e: Error) => onError(e.message));
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  }

  if (!detail)
    return (
      <Loading label="Loading conversation" className="flex flex-1 flex-col gap-3 p-5">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="ml-auto h-12 w-2/3 rounded-2xl" />
        <Skeleton className="h-10 w-1/2 rounded-2xl" />
      </Loading>
    );

  return (
    <>
      <header className="flex items-center gap-3 border-b border-neutral-100 px-3 py-2.5 sm:px-4">
        <button className="btn btn-ghost -ml-1 p-1.5 md:hidden" onClick={onBack} aria-label="Back to conversations">
          <ArrowLeft className="size-4" />
        </button>
        <Avatar name={detail.contact_name} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-semibold text-neutral-900">{nameOf(detail)}</span>
            <StatusBadge status={detail.status} />
          </div>
          <div className="text-xs text-neutral-500">WhatsApp · through your agent</div>
        </div>
        {detail.status === "ai" ? (
          <button className="btn btn-secondary" onClick={() => setStatus("human")} disabled={busyStatus}>
            <UserRound className="size-4" /> <span className="hidden sm:inline">Take over</span>
          </button>
        ) : (
          <button className="btn btn-secondary" onClick={() => setStatus("ai")} disabled={busyStatus}>
            <Bot className="size-4" /> <span className="hidden sm:inline">Hand back to AI</span>
          </button>
        )}
        <button
          className="btn btn-ghost p-2 text-neutral-400 hover:text-rose-600"
          onClick={remove}
          aria-label="Delete conversation"
        >
          <Trash2 className="size-4" />
        </button>
      </header>

      {detail.status !== "ai" && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-amber-100 bg-amber-50 px-4 py-2 text-xs text-amber-800"
        >
          <span className="flex-1">
            {detail.status === "needs_human"
              ? "This contact asked for a person. The AI is paused for them: reply below, or hand the chat back to the AI."
              : "You took over this chat, so the AI won't answer new messages. Hand it back to the AI to resume automatic answers."}
          </span>
          <button
            className="font-semibold underline underline-offset-2 hover:text-amber-950"
            onClick={() => setStatus("ai")}
            disabled={busyStatus}
          >
            Hand back to AI
          </button>
        </div>
      )}

      <div className="flex-1 space-y-3 overflow-y-auto bg-neutral-50/70 px-3 py-4 sm:px-5">
        {detail.messages.map((m) => (
          <Bubble
            key={m.id}
            role={m.role}
            text={m.content}
            kind={m.kind}
            time={timeAgo(m.created_at)}
            status={m.status}
            sources={m.sources}
          />
        ))}
        <div ref={bottom} />
      </div>

      <div className="border-t border-neutral-100 p-3">
        <div className="flex items-end gap-2">
          <textarea
            className="input max-h-40 min-h-[2.75rem] flex-1 resize-none"
            rows={1}
            placeholder={
              detail.status === "ai" ? "Reply as your team (this takes the chat over from the AI)" : "Reply as your team"
            }
            aria-label="Reply"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
            maxLength={4000}
          />
          <button className="btn btn-primary h-11" onClick={send} disabled={sending || !text.trim()} aria-label="Send reply">
            {sending ? <Spinner className="size-4 text-white/80" /> : <SendHorizontal className="size-4" />}
          </button>
        </div>
      </div>
      {confirmDialog}
    </>
  );
}

function StatusBadge({ status }: { status: WaStatus }) {
  const s = STATUS[status];
  return <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${s.tone}`}>{s.label}</span>;
}

function Avatar({ name }: { name: string | null }) {
  const initials = (name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
  return (
    <span
      className="flex size-10 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-sm font-semibold text-emerald-800"
      aria-hidden
    >
      {initials || <UserRound className="size-5" />}
    </span>
  );
}
