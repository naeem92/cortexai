"use client";

import {
  AlertTriangle,
  ArrowUp,
  BrainCircuit,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  FileText,
  Library,
  MessageSquarePlus,
  PanelLeft,
  Square,
  Trash2,
} from "lucide-react";
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Drawer, Loading, ProgressBar, Skeleton, TypingDots, useConfirm } from "@/components/ui";
import { api, streamChat, timeAgo, type Conversation, type KnowledgeBase, type Source, documentLink } from "@/lib/api";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources: Source[];
  error?: string;
  pending?: boolean;
}

const EXAMPLES = [
  "Summarize the main points of these documents.",
  "What are the key deadlines or dates mentioned?",
  "List any obligations or requirements, with sources.",
];

export default function ChatPage() {
  const [confirmDialog, ask] = useConfirm();
  const [conversations, setConversations] = useState<Conversation[] | null>(null); // null while loading
  const [kbs, setKbs] = useState<KnowledgeBase[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [selectedKbs, setSelectedKbs] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [loadingConv, setLoadingConv] = useState(false);
  const [focus, setFocus] = useState<{ msg: string; rank: number | null } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false); // conversation list drawer on narrow screens
  const [sourcesOpen, setSourcesOpen] = useState(false); // sources drawer where the side panel is hidden
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const refreshConversations = useCallback(
    () =>
      api
        .conversations()
        .then(setConversations)
        .catch(() => setConversations((c) => c ?? [])),
    [],
  );

  const openConversation = useCallback(async (id: string) => {
    abortRef.current?.abort();
    setHistoryOpen(false);
    setActiveId(id);
    setLoadingConv(true);
    try {
      const conv = await api.conversation(id);
      setMessages(conv.messages.map((m) => ({ ...m })));
      setSelectedKbs(conv.knowledge_base_ids);
      setFocus(null);
    } finally {
      setLoadingConv(false);
    }
  }, []);

  useEffect(() => {
    refreshConversations();
    api.knowledgeBases().then(setKbs).catch(() => {});
    const params = new URLSearchParams(window.location.search);
    const c = params.get("c");
    const kb = params.get("kb");
    if (c) openConversation(c);
    else if (kb) setSelectedKbs([kb]);
  }, [refreshConversations, openConversation]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  function newChat() {
    abortRef.current?.abort();
    setHistoryOpen(false);
    setActiveId(null);
    setMessages([]);
    setFocus(null);
  }

  async function deleteConversation(id: string) {
    const title = conversations?.find((c) => c.id === id)?.title;
    const ok = await ask({
      title: "Delete this conversation?",
      confirmLabel: "Delete conversation",
      message: (
        <>
          <p>
            {title ? (
              <>
                <strong className="font-medium text-slate-900">{title}</strong> and all its messages
              </>
            ) : (
              "This conversation and all its messages"
            )}{" "}
            will be permanently deleted. Your documents are not affected.
          </p>
          <p className="font-medium text-rose-600">This can’t be undone.</p>
        </>
      ),
    });
    if (!ok) return;
    await api.deleteConversation(id);
    if (id === activeId) newChat();
    refreshConversations();
  }

  const update = (id: string, fn: (m: ChatMessage) => ChatMessage) =>
    setMessages((ms) => ms.map((m) => (m.id === id ? fn(m) : m)));

  async function send(text: string) {
    const question = text.trim();
    if (!question || streaming) return;
    const tempId = `pending-${Date.now()}`;
    setInput("");
    setMessages((ms) => [
      ...ms,
      { id: `user-${Date.now()}`, role: "user", content: question, sources: [] },
      { id: tempId, role: "assistant", content: "", sources: [], pending: true },
    ]);
    setFocus({ msg: tempId, rank: null });
    setStreaming(true);
    const controller = new AbortController();
    abortRef.current = controller;
    let msgId = tempId;
    try {
      await streamChat(
        { question, conversation_id: activeId, knowledge_base_ids: selectedKbs },
        (e) => {
          if (e.type === "conversation") {
            setActiveId(e.conversation_id);
          } else if (e.type === "sources") {
            update(msgId, (m) => ({ ...m, sources: e.sources }));
          } else if (e.type === "token") {
            update(msgId, (m) => ({ ...m, content: m.content + e.content }));
          } else if (e.type === "error") {
            update(msgId, (m) => ({ ...m, error: e.message }));
          } else if (e.type === "done") {
            update(msgId, (m) => ({ ...m, id: e.message_id }));
            setFocus((f) => (f?.msg === msgId ? { ...f, msg: e.message_id } : f));
            msgId = e.message_id;
          }
        },
        controller.signal,
      );
    } catch (err) {
      update(msgId, (m) => ({ ...m, error: (err as Error).message }));
    } finally {
      update(msgId, (m) => ({ ...m, pending: false }));
      setStreaming(false);
      refreshConversations();
    }
  }

  const focusedMsg =
    messages.find((m) => m.id === focus?.msg) ?? [...messages].reverse().find((m) => m.role === "assistant");

  function cite(msgId: string, rank: number | null) {
    setFocus({ msg: msgId, rank });
    // Below xl the sources column is hidden, so show the sources in a drawer instead.
    if (!window.matchMedia("(min-width: 80rem)").matches) setSourcesOpen(true);
  }
  const closeHistory = useCallback(() => setHistoryOpen(false), []);
  const closeSources = useCallback(() => setSourcesOpen(false), []);
  const history = (
    <ConversationList
      conversations={conversations}
      activeId={activeId}
      onNew={newChat}
      onOpen={openConversation}
      onDelete={deleteConversation}
    />
  );

  return (
    <div className="flex h-full">
      {confirmDialog}
      {/* Conversations */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white md:flex">{history}</aside>
      <Drawer open={historyOpen} onClose={closeHistory} side="left" title="Conversations" widthClass="max-w-xs">
        {history}
      </Drawer>

      {/* Chat */}
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="relative flex items-center gap-2 border-b border-slate-200 bg-white px-3 py-2.5 sm:gap-3 sm:px-6 sm:py-3">
          <button
            className="btn btn-ghost p-1.5 md:hidden"
            onClick={() => setHistoryOpen(true)}
            aria-label="Show conversations"
          >
            <PanelLeft className="size-5" />
          </button>
          <h1 className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-900">
            {conversations?.find((c) => c.id === activeId)?.title ?? "New conversation"}
          </h1>
          <KbPicker kbs={kbs} selected={selectedKbs} onChange={setSelectedKbs} />
          {streaming && <ProgressBar className="absolute inset-x-0 -bottom-px" />}
        </header>

        <div className="flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-8">
            {loadingConv && <MessagesSkeleton />}
            {!loadingConv && messages.length === 0 && <Welcome onPick={send} hasKbs={kbs.length > 0} />}
            <div className={`space-y-6 ${loadingConv ? "hidden" : ""}`}>
              {messages.map((m) =>
                m.role === "user" ? (
                  <div key={m.id} className="flex animate-fade-in justify-end">
                    <div className="max-w-[85%] rounded-2xl rounded-br-md bg-brand-600 px-4 py-2.5 text-[15px] leading-6 whitespace-pre-wrap text-white shadow-sm shadow-brand-600/20">
                      {m.content}
                    </div>
                  </div>
                ) : (
                  <AssistantMessage
                    key={m.id}
                    message={m}
                    focused={focusedMsg?.id === m.id}
                    onCite={(rank) => cite(m.id, rank)}
                  />
                ),
              )}
            </div>
            <div ref={bottomRef} />
          </div>
        </div>

        <div className="border-t border-slate-200 bg-white px-3 py-3 sm:px-6 sm:py-4">
          <div className="mx-auto max-w-3xl">
            <div className="flex items-end gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm transition focus-within:border-brand-500 focus-within:shadow-md focus-within:ring-4 focus-within:ring-brand-100">
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e: KeyboardEvent<HTMLTextAreaElement>) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    send(input);
                  }
                }}
                rows={Math.min(6, Math.max(1, input.split("\n").length))}
                placeholder="Ask a question about your documents…"
                aria-label="Question"
                className="max-h-48 flex-1 resize-none bg-transparent px-2 py-1.5 text-[15px] outline-none placeholder:text-slate-400"
              />
              {streaming ? (
                <button className="btn btn-secondary size-9 p-0" onClick={() => abortRef.current?.abort()} aria-label="Stop">
                  <Square className="size-3.5 fill-current" />
                </button>
              ) : (
                <button
                  className="btn btn-primary size-9 p-0"
                  onClick={() => send(input)}
                  disabled={!input.trim()}
                  aria-label="Send"
                >
                  <ArrowUp className="size-4" />
                </button>
              )}
            </div>
            <p className="mt-2 hidden text-center text-[11px] text-slate-400 sm:block">
              Answers come only from your documents. Check important facts against the sources.
            </p>
          </div>
        </div>
      </section>

      {/* Sources */}
      <aside className="hidden w-80 shrink-0 flex-col border-l border-slate-200 bg-white xl:flex">
        <header className="border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-900">Sources</h2>
          <p className="text-xs text-slate-500">Passages retrieved for the selected answer</p>
        </header>
        <SourceList sources={focusedMsg?.sources ?? []} highlight={focus?.rank ?? null} />
      </aside>
      <Drawer
        open={sourcesOpen}
        onClose={closeSources}
        title="Sources"
        subtitle="Passages retrieved for the selected answer"
        widthClass="max-w-md"
      >
        <SourceList sources={focusedMsg?.sources ?? []} highlight={focus?.rank ?? null} />
      </Drawer>
    </div>
  );
}

function Welcome({ onPick, hasKbs }: { onPick: (q: string) => void; hasKbs: boolean }) {
  return (
    <div className="flex animate-fade-in flex-col items-center py-8 text-center sm:py-12">
      <div className="rounded-2xl bg-gradient-to-br from-brand-500 to-violet-500 p-3 text-white shadow-lg shadow-brand-500/20">
        <BrainCircuit className="size-7" />
      </div>
      <h2 className="mt-5 text-xl font-semibold tracking-tight text-slate-900">Ask your documents anything</h2>
      <p className="mt-2 max-w-md text-sm text-slate-500">
        {hasKbs
          ? "CortexAI searches the selected knowledge bases and answers with citations to the exact passages."
          : "Create a knowledge base and upload documents first, then ask questions here."}
      </p>
      {hasKbs && (
        <div className="mt-8 grid w-full gap-2 sm:grid-cols-3">
          {EXAMPLES.map((q) => (
            <button
              key={q}
              onClick={() => onPick(q)}
              className="card px-4 py-3 text-left text-sm text-slate-600 transition duration-150 hover:-translate-y-0.5 hover:border-brand-200 hover:text-slate-900 hover:shadow-md active:translate-y-0"
            >
              {q}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function AssistantMessage({
  message,
  focused,
  onCite,
}: {
  message: ChatMessage;
  focused: boolean;
  onCite: (rank: number) => void;
}) {
  const [copied, setCopied] = useState(false);
  // Turn [n] markers into links the custom renderer shows as citation chips.
  const content = message.content.replace(/\[(\d{1,2})\](?!\()/g, "[$1](#cite-$1)");

  return (
    <div className="flex animate-fade-in gap-3">
      <div
        className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-brand-500 to-violet-500 text-white ${
          message.pending ? "animate-pulse" : ""
        }`}
      >
        <BrainCircuit className="size-4" />
      </div>
      <div className="min-w-0 flex-1">
        {message.pending && !message.content && !message.error && (
          <Loading label={message.sources.length ? "Writing answer" : "Searching your documents"} className="py-1">
            <div className="flex items-center gap-2.5 text-sm text-slate-500" aria-hidden>
              <TypingDots />
              {message.sources.length
                ? `Found ${message.sources.length} passage${message.sources.length > 1 ? "s" : ""}. Writing answer…`
                : "Searching your documents…"}
            </div>
            <div className="mt-3 space-y-2.5">
              <Skeleton className="h-3.5 w-11/12" />
              <Skeleton className="h-3.5 w-4/5" />
              <Skeleton className="h-3.5 w-3/5" />
            </div>
          </Loading>
        )}
        {message.content && (
          <div className={`prose-answer ${message.pending ? "streaming-caret" : ""}`} aria-busy={message.pending}>
            <Markdown
              remarkPlugins={[remarkGfm]}
              components={{
                table: ({ children }) => (
                  <div className="table-scroll">
                    <table>{children}</table>
                  </div>
                ),
                a: ({ href, children }) => {
                  const rank = href?.startsWith("#cite-") ? Number(href.slice(6)) : null;
                  // A model can cite a number it was never given; don't dress that up as a real source.
                  if (rank !== null && !message.sources[rank - 1]) return <span>[{rank}]</span>;
                  if (rank !== null) {
                    return (
                      <button
                        onClick={() => onCite(rank)}
                        className="mx-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-brand-50 px-1 align-text-top text-[11px] font-semibold text-brand-700 transition-colors hover:bg-brand-600 hover:text-white"
                        title={message.sources[rank - 1]?.filename ?? `Source ${rank}`}
                      >
                        {rank}
                      </button>
                    );
                  }
                  return (
                    <a href={href} target="_blank" rel="noreferrer" className="text-brand-600 underline">
                      {children}
                    </a>
                  );
                },
              }}
            >
              {content}
            </Markdown>
          </div>
        )}
        {message.error && (
          <div className="mt-2 flex animate-fade-in items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            {message.error}
          </div>
        )}
        {!message.pending && message.content && (
          <div className="mt-2 flex animate-fade-in items-center gap-3 text-xs text-slate-400">
            <button
              className="inline-flex items-center gap-1 rounded transition-colors hover:text-slate-700"
              onClick={() => {
                navigator.clipboard.writeText(message.content);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              {copied ? "Copied" : "Copy"}
            </button>
            {message.sources.length > 0 && (
              <button
                className={`inline-flex items-center gap-1 rounded transition-colors hover:text-slate-700 ${focused ? "text-brand-600" : ""}`}
                onClick={() => onCite(1)}
              >
                <FileText className="size-3.5" />
                {message.sources.length} source{message.sources.length > 1 ? "s" : ""}
              </button>
            )}
          </div>
        )}
        {/* Sources inline on narrow screens, where the side panel is hidden */}
        {message.sources.length > 0 && !message.pending && (
          <div className="mt-3 flex flex-wrap gap-1.5 xl:hidden">
            {message.sources.map((s) => (
              <SourceLink key={s.rank} source={s} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function SourceLink({ source }: { source: Source }) {
  const label = `[${source.rank}] ${source.filename}${source.page_number ? ` p.${source.page_number}` : ""}`;
  return source.document_id ? (
    <a
      {...documentLink(source.document_id, source.filename, source.page_number, source.chunk_id, source.content)}
      className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-600 transition-colors hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700"
    >
      {label}
    </a>
  ) : (
    <span className="rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-500">{label}</span>
  );
}

function SourceList({ sources, highlight }: { sources: Source[]; highlight: number | null }) {
  const refs = useRef<Record<number, HTMLDivElement | null>>({});
  useEffect(() => {
    if (highlight) refs.current[highlight]?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [highlight, sources]);

  if (!sources.length) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-8 text-center text-sm text-slate-400">
        <FileText className="mb-2 size-6" />
        Sources for an answer appear here.
      </div>
    );
  }
  return (
    <div className="flex-1 space-y-3 overflow-y-auto p-4">
      {sources.map((s) => (
        <div
          key={s.rank}
          ref={(el) => {
            refs.current[s.rank] = el;
          }}
          className={`rounded-xl border p-3 transition duration-200 ${
            highlight === s.rank ? "border-brand-400 bg-brand-50/50 ring-2 ring-brand-100" : "border-slate-200 hover:border-slate-300"
          }`}
        >
          <div className="flex items-start gap-2">
            <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-brand-600 text-[11px] font-semibold text-white">
              {s.rank}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-slate-800" title={s.filename}>
                {s.filename}
              </div>
              <div className="text-xs text-slate-500">{s.page_number ? `Page ${s.page_number}` : "Text document"}</div>
            </div>
            {s.document_id && (
              <a
                {...documentLink(s.document_id, s.filename, s.page_number, s.chunk_id, s.content)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                title={/\.pdf$/i.test(s.filename) ? "Open the PDF at this passage" : "Open original document"}
                aria-label={/\.pdf$/i.test(s.filename) ? "Open the PDF at this passage" : "Open original document"}
              >
                <ExternalLink className="size-3.5" />
              </a>
            )}
          </div>
          <div className="mt-2 flex items-center gap-2" title="Similarity to your question">
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-emerald-500 transition-[width] duration-500"
                style={{ width: `${Math.max(0, Math.min(1, s.relevance_score)) * 100}%` }}
              />
            </div>
            <span className="text-[11px] text-slate-500 tabular-nums">{Math.round(s.relevance_score * 100)}%</span>
          </div>
          <p className="mt-2 line-clamp-[8] text-xs leading-5 whitespace-pre-wrap text-slate-600">{s.content}</p>
        </div>
      ))}
    </div>
  );
}

function KbPicker({
  kbs,
  selected,
  onChange,
}: {
  kbs: KnowledgeBase[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const label =
    selected.length === 0
      ? "All knowledge bases"
      : selected.length === 1
        ? (kbs.find((k) => k.id === selected[0])?.name ?? "1 knowledge base")
        : `${selected.length} knowledge bases`;
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]);

  return (
    <div className="relative" ref={ref}>
      <button className="btn btn-secondary py-1.5 text-xs" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <Library className="size-3.5" />
        <span className="max-w-28 truncate sm:max-w-40">{label}</span>
        <ChevronDown className={`size-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="absolute right-0 z-20 mt-1 w-64 animate-fade-in rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg">
          <button
            onClick={() => onChange([])}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-slate-50"
          >
            <Check className={`size-4 ${selected.length === 0 ? "text-brand-600" : "invisible"}`} />
            All knowledge bases
          </button>
          <div className="my-1 border-t border-slate-100" />
          {kbs.length === 0 && <p className="px-2.5 py-2 text-xs text-slate-400">No knowledge bases yet</p>}
          {kbs.map((kb) => (
            <button
              key={kb.id}
              onClick={() => toggle(kb.id)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-slate-50"
            >
              <Check className={`size-4 ${selected.includes(kb.id) ? "text-brand-600" : "invisible"}`} />
              <span className="flex-1 truncate">{kb.name}</span>
              <span className="text-xs text-slate-400">{kb.indexed_count}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ConversationList({
  conversations,
  activeId,
  onNew,
  onOpen,
  onDelete,
}: {
  conversations: Conversation[] | null;
  activeId: string | null;
  onNew: () => void;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <>
      <div className="p-3">
        <button className="btn btn-secondary w-full" onClick={onNew}>
          <MessageSquarePlus className="size-4" /> New chat
        </button>
      </div>
      <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-3" aria-label="Conversations">
        {conversations === null && (
          <Loading label="Loading conversations" className="space-y-1 px-1">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="space-y-1.5 px-2 py-2">
                <Skeleton className="h-3.5" />
                <Skeleton className="h-2.5 w-16" />
              </div>
            ))}
          </Loading>
        )}
        {conversations?.length === 0 && <p className="px-3 py-2 text-xs text-slate-400">No conversations yet</p>}
        {conversations?.map((c) => (
          <div
            key={c.id}
            className={`group flex items-center rounded-lg transition-colors ${
              c.id === activeId ? "bg-brand-50/70 text-brand-900" : "hover:bg-slate-50"
            }`}
          >
            <button
              onClick={() => onOpen(c.id)}
              aria-current={c.id === activeId ? "true" : undefined}
              className="min-w-0 flex-1 px-3 py-2 text-left"
            >
              <div className={`truncate text-sm ${c.id === activeId ? "font-medium" : "text-slate-800"}`}>{c.title}</div>
              <div className="text-[11px] text-slate-400">{timeAgo(c.updated_at)}</div>
            </button>
            <button
              onClick={() => onDelete(c.id)}
              className="mr-1 rounded p-1.5 text-slate-400 opacity-100 transition hover:bg-rose-50 hover:text-rose-600 focus:opacity-100 md:opacity-0 md:group-hover:opacity-100"
              aria-label={`Delete ${c.title}`}
            >
              <Trash2 className="size-3.5" />
            </button>
          </div>
        ))}
      </nav>
    </>
  );
}

function MessagesSkeleton() {
  return (
    <Loading label="Loading conversation" className="space-y-6">
      {[0, 1].map((i) => (
        <div key={i} className="space-y-6">
          <div className="flex justify-end">
            <Skeleton className="h-10 w-2/3 max-w-sm rounded-2xl rounded-br-md bg-brand-100" />
          </div>
          <div className="flex gap-3">
            <Skeleton className="size-7 shrink-0 rounded-lg" />
            <div className="flex-1 space-y-2.5 pt-1">
              <Skeleton className="h-3.5 w-11/12" />
              <Skeleton className="h-3.5 w-full" />
              <Skeleton className="h-3.5 w-3/4" />
            </div>
          </div>
        </div>
      ))}
    </Loading>
  );
}
