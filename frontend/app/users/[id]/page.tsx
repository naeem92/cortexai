"use client";

import {
  Activity,
  ArrowLeft,
  Eye,
  FileText,
  HardDrive,
  LayoutDashboard,
  Library,
  MessageCircle,
  MessagesSquare,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { EmptyState, ErrorBanner, Loading, Skeleton, Spinner, StatusBadge } from "@/components/ui";
import {
  api,
  documentLink,
  formatBytes,
  timeAgo,
  type AccountDetail,
  type Conversation,
  type Doc,
  type KnowledgeBase,
  type Message,
  type WaConversation,
} from "@/lib/api";
import { AgentStatus, Avatar, OwnerBadge } from "../parts";

type Tab = "overview" | "documents" | "chats" | "whatsapp" | "activity";
const TABS: { id: Tab; label: string; icon: typeof Eye }[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "documents", label: "Documents", icon: FileText },
  { id: "chats", label: "Chats", icon: MessagesSquare },
  { id: "whatsapp", label: "WhatsApp", icon: MessageCircle },
  { id: "activity", label: "Activity", icon: Activity },
];

export default function AccountPage() {
  const { id } = useParams<{ id: string }>();
  const [account, setAccount] = useState<AccountDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [openChat, setOpenChat] = useState<string | null>(null);

  useEffect(() => {
    api.accounts
      .get(id)
      .then(setAccount)
      .catch((e) => setError(e.message));
  }, [id]);

  return (
    <div className="page">
      <Link href="/users" className="btn btn-ghost -ml-3 mb-4 px-3 py-1.5 text-sm">
        <ArrowLeft className="size-4" />
        Back to Users
      </Link>
      {error && <ErrorBanner message={error} />}
      {!account && !error && (
        <Loading label="Loading account" className="card flex items-center gap-4 p-5">
          <Skeleton className="size-12 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-3 w-64" />
          </div>
        </Loading>
      )}
      {account && (
        <>
          <div className="card mb-4 flex flex-wrap items-center gap-4 p-4 sm:p-5">
            <Avatar name={account.name} large />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-lg font-semibold text-neutral-900">{account.name}</h1>
                {account.is_admin && <OwnerBadge />}
              </div>
              <p className="truncate text-sm text-neutral-500">{account.email}</p>
              <p className="mt-0.5 text-xs text-neutral-500">
                Joined {timeAgo(account.created_at)} · last sign-in{" "}
                {account.last_login_at ? timeAgo(account.last_login_at) : "not recorded yet"}
              </p>
            </div>
          </div>
          <p className="mb-6 flex items-center gap-2 text-xs text-neutral-500">
            <Eye className="size-3.5" aria-hidden="true" />
            Read-only view. Nothing here changes this account, and they are not signed out or notified.
          </p>

          <div role="tablist" aria-label="Account" className="-mx-4 mb-6 overflow-x-auto px-4 sm:mx-0 sm:px-0">
            <div className="inline-flex min-w-full gap-1 border-b border-neutral-200 sm:min-w-0">
              {TABS.map(({ id: t, label, icon: Icon }) => (
                <button
                  key={t}
                  role="tab"
                  aria-selected={tab === t}
                  onClick={() => setTab(t)}
                  className={`-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${
                    tab === t
                      ? "rounded-t-lg border-neutral-800 bg-neutral-100 text-neutral-900"
                      : "rounded-t-lg border-transparent text-neutral-500 hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-800"
                  }`}
                >
                  <Icon className="size-4" />
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="animate-fade-in" key={tab}>
            {tab === "overview" && (
              <Overview
                account={account}
                openChat={(c) => {
                  setOpenChat(c);
                  setTab("chats");
                }}
              />
            )}
            {tab === "documents" && <Documents userId={id} />}
            {tab === "chats" && <Chats userId={id} initial={openChat} />}
            {tab === "whatsapp" && (
              <>
                <div className="card mb-4 flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                  <span className="text-sm font-medium text-neutral-900">WhatsApp agent</span>
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-500">
                    <AgentStatus conn={account.whatsapp} />
                    {account.whatsapp.last_poll_at && <span>checked {timeAgo(account.whatsapp.last_poll_at)}</span>}
                  </span>
                  {account.whatsapp.status === "error" && account.whatsapp.error && (
                    <p className="w-full text-xs text-rose-700">{account.whatsapp.error}</p>
                  )}
                </div>
                <WhatsApp userId={id} isOwner={account.is_admin} />
              </>
            )}
            {tab === "activity" && <ActivityTab account={account} />}
          </div>
        </>
      )}
    </div>
  );
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function Overview({ account, openChat }: { account: AccountDetail; openChat: (id: string) => void }) {
  const s = account.stats;
  const tiles = [
    { label: "Knowledge bases", value: s.knowledge_bases.toLocaleString(), icon: Library },
    {
      label: "Documents",
      value: s.documents.toLocaleString(),
      icon: FileText,
      hint: `${s.documents_by_status.indexed} indexed${s.documents_by_status.failed ? ` · ${s.documents_by_status.failed} failed` : ""}`,
    },
    {
      label: "Chats",
      value: s.conversations.toLocaleString(),
      icon: MessagesSquare,
      hint: plural(s.questions, "question asked", "questions asked"),
    },
    {
      label: "Storage",
      value: formatBytes(s.storage_bytes),
      icon: HardDrive,
      hint: plural(s.chunks, "passage indexed", "passages indexed"),
    },
  ];
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {tiles.map(({ label, value, icon: Icon, hint }) => (
          <div key={label} className="card p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2 text-neutral-500">
              <span className="truncate text-xs font-medium sm:text-sm">{label}</span>
              <span className="rounded-md bg-brand-50 p-1.5 text-brand-600">
                <Icon className="size-4" />
              </span>
            </div>
            <div className="mt-3 text-2xl font-semibold tracking-tight text-neutral-900 tabular-nums">{value}</div>
            {hint && <div className="mt-1 text-xs text-neutral-500">{hint}</div>}
          </div>
        ))}
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Panel title="Recent documents">
          {s.recent_documents.length === 0 ? (
            <p className="px-5 py-6 text-sm text-neutral-500">No documents yet.</p>
          ) : (
            <ul className="divide-y divide-neutral-100">
              {s.recent_documents.map((d) => (
                <DocRow key={d.id} doc={d} userId={account.id} />
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Recent chats">
          {s.recent_conversations.length === 0 ? (
            <p className="px-5 py-6 text-sm text-neutral-500">No chats yet.</p>
          ) : (
            <ul className="divide-y divide-neutral-100">
              {s.recent_conversations.map((c) => (
                <li key={c.id}>
                  <button
                    onClick={() => openChat(c.id)}
                    className="flex w-full items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-neutral-50"
                  >
                    <MessagesSquare className="size-4 shrink-0 text-neutral-400" />
                    <span className="min-w-0 flex-1 truncate text-sm text-neutral-800">{c.title}</span>
                    <span className="shrink-0 text-xs text-neutral-500">{timeAgo(c.updated_at)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}

function Documents({ userId }: { userId: string }) {
  const [data, setData] = useState<{ kbs: KnowledgeBase[]; docs: Doc[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    Promise.all([api.accounts.knowledgeBases(userId), api.accounts.documents(userId)])
      .then(([kbs, docs]) => setData({ kbs, docs }))
      .catch((e) => setError(e.message));
  }, [userId]);

  if (error) return <ErrorBanner message={error} />;
  if (!data) return <ListSkeleton />;
  if (data.kbs.length === 0)
    return (
      <EmptyState icon={<Library className="size-5" />} title="No knowledge bases">
        This user hasn&apos;t created any yet.
      </EmptyState>
    );
  return (
    <div className="space-y-6">
      {data.kbs.map((kb) => {
        const docs = data.docs.filter((d) => d.knowledge_base_id === kb.id);
        return (
          <Panel
            key={kb.id}
            title={kb.name}
            aside={`${kb.indexed_count} of ${kb.document_count} indexed`}
            subtitle={kb.description || undefined}
          >
            {docs.length === 0 ? (
              <p className="px-5 py-6 text-sm text-neutral-500">No documents in this knowledge base.</p>
            ) : (
              <ul className="divide-y divide-neutral-100">
                {docs.map((d) => (
                  <DocRow key={d.id} doc={d} userId={userId} detailed />
                ))}
              </ul>
            )}
          </Panel>
        );
      })}
    </div>
  );
}

function DocRow({ doc, userId, detailed = false }: { doc: Doc; userId: string; detailed?: boolean }) {
  return (
    <li className="flex items-start gap-3 px-5 py-3">
      <FileText className="mt-0.5 size-4 shrink-0 text-neutral-400" />
      <div className="min-w-0 flex-1">
        <a
          {...documentLink(doc.id, doc.filename, null, null, undefined, userId)}
          className="block truncate text-sm font-medium text-neutral-800 hover:text-brand-700 hover:underline"
          title={`Open ${doc.filename}`}
        >
          {doc.filename}
        </a>
        <div className="mt-0.5 text-xs text-neutral-500">
          {formatBytes(doc.file_size)}
          {detailed && doc.page_count > 0 && ` · ${doc.page_count} pages`}
          {detailed && doc.chunk_count > 0 && ` · ${doc.chunk_count} passages`} · uploaded {timeAgo(doc.created_at)}
        </div>
        {doc.error && <div className="mt-1 text-xs text-rose-600">{doc.error}</div>}
      </div>
      <StatusBadge status={doc.status} />
    </li>
  );
}

function Chats({ userId, initial }: { userId: string; initial: string | null }) {
  const [list, setList] = useState<Conversation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(initial);
  useEffect(() => {
    api.accounts
      .conversations(userId)
      .then((l) => {
        setList(l);
        setSelected((s) => (s && l.some((c) => c.id === s) ? s : (l[0]?.id ?? null))); // a WhatsApp chat from Overview isn't listed here
      })
      .catch((e) => setError(e.message));
  }, [userId]);

  if (error) return <ErrorBanner message={error} />;
  if (!list) return <ListSkeleton />;
  if (list.length === 0)
    return (
      <EmptyState icon={<MessagesSquare className="size-5" />} title="No chats">
        This user hasn&apos;t asked anything yet.
      </EmptyState>
    );
  return (
    <Split
      list={list.map((c) => ({ id: c.id, title: c.title, time: c.updated_at }))}
      selected={selected}
      onSelect={setSelected}
      detail={selected && <Transcript key={selected} load={() => api.accounts.conversation(userId, selected)} userId={userId} />}
    />
  );
}

function WhatsApp({ userId, isOwner }: { userId: string; isOwner: boolean }) {
  const [list, setList] = useState<WaConversation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    api.accounts
      .whatsapp(userId)
      .then((l) => {
        setList(l);
        setSelected(l[0]?.id ?? null);
      })
      .catch((e) => setError(e.message));
  }, [userId]);

  if (error) return <ErrorBanner message={error} />;
  if (!list) return <ListSkeleton />;
  if (list.length === 0)
    return (
      <EmptyState icon={<MessageCircle className="size-5" />} title="No WhatsApp chats">
        {isOwner
          ? "Chats with your WhatsApp agent will show up here."
          : "Their private WhatsApp assistant's chats appear here once they connect an agent and message it."}
      </EmptyState>
    );
  return (
    <Split
      list={list.map((c) => ({ id: c.id, title: c.contact_name || c.wa_id, time: c.updated_at, preview: c.last_message }))}
      selected={selected}
      onSelect={setSelected}
      detail={selected && <Transcript key={selected} load={() => api.accounts.whatsappChat(userId, selected)} userId={userId} />}
    />
  );
}

function ActivityTab({ account }: { account: AccountDetail }) {
  const a = account.activity;
  const when = (iso: string | null) => (iso ? `${timeAgo(iso)} · ${new Date(iso).toLocaleString()}` : "—");
  const rows: [string, ReactNode][] = [
    ["Joined", when(account.created_at)],
    ["Last sign-in", account.last_login_at ? when(account.last_login_at) : "Not recorded yet (recorded from now on)"],
    ["Devices signed in now", a.signed_in_devices],
    ["Failed sign-ins, last 15 minutes", a.recent_failed_sign_ins],
    ["Last upload", when(a.last_upload_at)],
    ["Documents that failed to index", a.failed_documents],
    ["Last message", when(a.last_message_at)],
    ["Web chats", a.web_chats],
    ["WhatsApp chats", a.whatsapp_chats],
    ["Messages (questions and answers)", a.messages],
    ["Questions asked", account.stats.questions],
    ["Average answer time", a.avg_response_ms == null ? "—" : `${(a.avg_response_ms / 1000).toFixed(1)} s`],
  ];
  return (
    <Panel title="Activity and usage" subtitle="From what the app already records. Page views and clicks are not tracked.">
      <dl className="divide-y divide-neutral-100">
        {rows.map(([label, value]) => (
          <div key={label} className="flex flex-wrap justify-between gap-x-6 gap-y-1 px-5 py-3 text-sm">
            <dt className="text-neutral-500">{label}</dt>
            <dd className="font-medium text-neutral-900 tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

/** A chat list beside the open chat; stacked on small screens. */
function Split({
  list,
  selected,
  onSelect,
  detail,
}: {
  list: { id: string; title: string; time: string; preview?: string }[];
  selected: string | null;
  onSelect: (id: string) => void;
  detail: ReactNode;
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <ul className="card max-h-[28rem] divide-y divide-neutral-100 overflow-y-auto lg:max-h-[40rem]" aria-label="Chats">
        {list.map((c) => (
          <li key={c.id}>
            <button
              onClick={() => onSelect(c.id)}
              aria-current={c.id === selected ? "true" : undefined}
              className={`w-full px-4 py-3 text-left transition-colors ${c.id === selected ? "selected" : "hover:bg-neutral-50"}`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className={`truncate text-sm ${c.id === selected ? "font-medium text-neutral-900" : "text-neutral-800"}`}>
                  {c.title}
                </span>
                <span className="shrink-0 text-xs text-neutral-500">{timeAgo(c.time)}</span>
              </div>
              {c.preview && <p className="mt-0.5 truncate text-xs text-neutral-500">{c.preview}</p>}
            </button>
          </li>
        ))}
      </ul>
      <div className="card min-h-64 p-4 sm:p-5">{detail}</div>
    </div>
  );
}

/** One conversation, read-only: the questions and the answers with their sources. */
function Transcript({ load, userId }: { load: () => Promise<{ messages: Message[] }>; userId: string }) {
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    load()
      .then((c) => setMessages(c.messages))
      .catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads once; the parent re-keys it per chat
  }, []);

  if (error) return <ErrorBanner message={error} />;
  if (!messages)
    return (
      <div className="flex items-center gap-2 text-sm text-neutral-500">
        <Spinner className="size-4 text-neutral-400" /> Loading chat…
      </div>
    );
  if (messages.length === 0) return <p className="text-sm text-neutral-500">This chat has no messages.</p>;
  return (
    <ol className="space-y-5">
      {messages.map((m) => (
        <li key={m.id} className={m.role === "user" ? "flex justify-end" : ""}>
          <div
            className={
              m.role === "user" ? "max-w-[85%] rounded-2xl rounded-br-md bg-brand-600 px-3.5 py-2 text-sm text-white" : "min-w-0"
            }
          >
            {m.role === "user" ? (
              <p className="whitespace-pre-wrap">{m.content}</p>
            ) : (
              <div className="prose-answer">
                <Markdown remarkPlugins={[remarkGfm]}>{m.content}</Markdown>
              </div>
            )}
            <div className={`mt-1 text-[11px] ${m.role === "user" ? "text-white/70" : "text-neutral-400"}`}>
              {new Date(m.created_at).toLocaleString()}
            </div>
            {m.sources.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {m.sources.map((s) => {
                  const label = `[${s.rank}] ${s.filename}${s.page_number ? `, p. ${s.page_number}` : ""}`;
                  return s.document_id ? (
                    <a
                      key={s.rank}
                      {...documentLink(s.document_id, s.filename, s.page_number, s.chunk_id, s.content, userId)}
                      className="rounded-full border border-neutral-200 bg-white px-2 py-0.5 text-xs text-neutral-600 transition-colors hover:border-brand-300 hover:text-brand-700"
                    >
                      {label}
                    </a>
                  ) : (
                    <span key={s.rank} className="rounded-full border border-neutral-200 px-2 py-0.5 text-xs text-neutral-400">
                      {label}
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

function Panel({ title, subtitle, aside, children }: { title: string; subtitle?: string; aside?: string; children: ReactNode }) {
  return (
    <section className="card overflow-hidden">
      <header className="flex items-start justify-between gap-4 border-b border-neutral-100 px-5 py-4">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold text-neutral-900">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-neutral-500">{subtitle}</p>}
        </div>
        {aside && <span className="shrink-0 text-xs text-neutral-500">{aside}</span>}
      </header>
      {children}
    </section>
  );
}

function ListSkeleton() {
  return (
    <Loading label="Loading" className="card space-y-3 p-5">
      <Skeleton className="h-4 w-1/3" />
      <Skeleton className="h-3 w-2/3" />
      <Skeleton className="h-3 w-1/2" />
    </Loading>
  );
}
