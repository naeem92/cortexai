import { PUBLIC_PATHS, SESSION_COOKIE, USER_COOKIE, parseUser, type SessionUser } from "@/lib/session";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000/api/v1";

const OFFLINE = "Cannot reach the DocsBrain backend. Is it running?";
const SESSION_SECONDS = 30 * 24 * 60 * 60; // the backend ends sessions after 30 days too

export type { SessionUser };
export interface SignedIn {
  token: string;
  user: SessionUser;
}

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const entry = document.cookie.split("; ").find((c) => c.startsWith(`${name}=`));
  return entry ? entry.slice(name.length + 1) : null;
}

function writeCookie(name: string, value: string, maxAge: number) {
  const secure = window.location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${name}=${value}; path=/; max-age=${maxAge}; samesite=lax${secure}`;
}

export const USER_EVENT = "cortexai-user";

export const auth = {
  get: () => readCookie(SESSION_COOKIE),
  /** The raw user cookie: a stable value for useSyncExternalStore; parse it with `parseUser`. */
  userCookie: () => readCookie(USER_COOKIE),
  set: ({ token, user }: SignedIn) => {
    writeCookie(SESSION_COOKIE, token, SESSION_SECONDS);
    auth.setUser(user);
  },
  setUser: (user: SessionUser) => {
    writeCookie(USER_COOKIE, encodeURIComponent(JSON.stringify(user)), SESSION_SECONDS);
    window.dispatchEvent(new Event(USER_EVENT)); // lets the sidebar show the new name at once
  },
  clear: () => {
    writeCookie(SESSION_COOKIE, "", 0);
    writeCookie(USER_COOKIE, "", 0);
    localStorage.removeItem("cortexai-password"); // the shared password from before accounts
  },
};
export { parseUser };

/** Adds the session token (if signed in) to a request. */
function withAuth(init: RequestInit = {}): RequestInit {
  const token = auth.get();
  if (!token) return init;
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  return { ...init, headers };
}

/** Missing or ended session: forget it and go to the login page. */
function handleUnauthorized(res: Response) {
  if (res.status !== 401 || PUBLIC_PATHS.includes(window.location.pathname)) return;
  auth.clear();
  // a full page load (not router.push) so no screen keeps polling with an ended session
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
}

export type DocStatus = "pending" | "processing" | "indexed" | "failed";

export interface KnowledgeBase {
  id: string;
  name: string;
  description: string;
  created_at: string;
  document_count: number;
  indexed_count: number;
  last_updated: string | null;
}

export interface Doc {
  id: string;
  knowledge_base_id: string;
  filename: string;
  file_type: string;
  file_size: number;
  status: DocStatus;
  error: string | null;
  page_count: number;
  chunk_count: number;
  created_at: string;
  updated_at: string;
}

export interface Chunk {
  id: string;
  chunk_index: number;
  page_number: number | null;
  content: string;
}

export interface Source {
  rank: number;
  document_id: string | null;
  chunk_id: string | null;
  filename: string;
  page_number: number | null;
  content: string;
  relevance_score: number;
}

export interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
  kind?: string | null; // WhatsApp replies: welcome, answer, not_found, handover, staff, error, send_failed…
  status?: MessageStatus | null; // WhatsApp messages only
  sources: Source[];
}

/** WhatsApp's delivery ticks: sent, delivered to the phone, read, or not sent. */
export type MessageStatus = "sent" | "delivered" | "read" | "failed";

export interface Conversation {
  id: string;
  title: string;
  knowledge_base_ids: string[];
  created_at: string;
  updated_at: string;
}

export type Provider = "ollama" | "gemini";

export interface Health {
  provider: Provider;
  runtime: { reachable: boolean; models: string[]; error: string | null };
  chat_model: string;
  chat_model_ready: boolean;
  embed_model: string;
  embed_model_ready: boolean;
}

export interface Stats {
  knowledge_bases: number;
  documents: number;
  documents_by_status: Record<DocStatus, number>;
  chunks: number;
  conversations: number;
  questions: number;
  storage_bytes: number;
  recent_documents: Doc[];
  recent_conversations: Conversation[];
}

export interface Settings {
  provider: Provider;
  chat_model: string;
  embed_model: string;
  top_k: number;
  max_distance: number;
  ollama_base_url: string;
  data_dir: string;
  max_upload_mb: number;
}

export interface DbTable {
  name: string;
  columns: string[];
  row_count: number;
}

export interface DbPage {
  name: string;
  columns: string[];
  total: number;
  rows: Record<string, unknown>[];
}

export interface WhatsAppConfig {
  enabled: boolean;
  agent_name: string;
  welcome_message: string;
  knowledge_base_ids: string[];
  handover_keywords: string;
  handover_message: string;
  handover_on_not_found: boolean;
  /** WhatsApp Agent Platform: the key and poll secret are environment variables on the server, never sent here. */
  agent_key_set: boolean;
  agent_poll_secret_set: boolean;
  agent_last_poll: AgentPoll | null;
}

export interface AgentPoll {
  at: string;
  ok: boolean;
  error: string | null;
  received: number;
}

export type WhatsAppConfigUpdate = Partial<Omit<WhatsAppConfig, "agent_key_set" | "agent_poll_secret_set" | "agent_last_poll">>;

export type WaStatus = "ai" | "needs_human" | "human";

export interface WaConversation {
  id: string;
  channel: "wa_agent"; // a chat with your WhatsApp agent
  wa_id: string;
  contact_name: string | null;
  status: WaStatus;
  updated_at: string;
  last_message: string;
  last_role: "user" | "assistant" | "";
}

export interface WaConversationDetail extends WaConversation {
  messages: Message[];
}

/** An account as the owner sees it on the Users pages (never the password). */
export interface Account extends SessionUser {
  created_at: string;
  last_login_at: string | null;
}

/** A WhatsApp agent connection. `key_hint` (the key's last 4 characters) is only ever sent to its own user. */
export interface AgentConnection {
  status: "connected" | "disconnected" | "error";
  key_hint?: string | null;
  error: string | null;
  connected_at: string | null;
  last_poll_at: string | null;
}

export interface AccountRow extends Account {
  documents: number;
  conversations: number;
  whatsapp: AgentConnection;
}

export interface AccountDetail extends Account {
  whatsapp: AgentConnection;
  stats: Stats;
  activity: {
    signed_in_devices: number;
    recent_failed_sign_ins: number;
    web_chats: number;
    whatsapp_chats: number;
    messages: number;
    last_message_at: string | null;
    last_upload_at: string | null;
    avg_response_ms: number | null;
    failed_documents: number;
  };
}

export interface WaTestReply {
  kind: string;
  text: string;
  handover: boolean;
  sources: Source[];
}

export interface WaAnalytics {
  days: number;
  per_day: { date: string; inbound: number; replies: number }[];
  inbound: number;
  contacts: number;
  all_contacts: number;
  needs_human: number;
  kinds: Record<string, number>;
  avg_response_ms: number | null;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, withAuth(init));
  } catch {
    throw new Error(OFFLINE);
  }
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => null);
    const detail = body?.detail;
    throw new Error(
      typeof detail === "string" ? detail : Array.isArray(detail) ? detail[0]?.msg : `Request failed (${res.status})`,
    );
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

/** File types the upload pickers accept. */
export const ACCEPT = ".pdf,.docx,.txt,.md";

export const api = {
  register: (name: string, email: string, password: string) =>
    request<SignedIn>("/auth/register", json("POST", { name, email, password })),
  login: (email: string, password: string) => request<SignedIn>("/auth/login", json("POST", { email, password })),
  logout: () => request<void>("/auth/logout", { method: "POST" }),
  forgotPassword: (email: string) => request<{ ok: boolean }>("/auth/forgot-password", json("POST", { email })),
  resetPassword: (token: string, password: string) =>
    request<{ ok: boolean }>("/auth/reset-password", json("POST", { token, password })),
  me: () => request<SessionUser>("/auth/me"),
  updateMe: (name: string, email: string, current_password = "") =>
    request<SessionUser>("/auth/me", json("PATCH", { name, email, current_password })),
  changePassword: (current_password: string, new_password: string) =>
    request<{ ok: boolean }>("/auth/password", json("POST", { current_password, new_password })),

  health: () => request<Health>("/health"),
  stats: () => request<Stats>("/stats"),
  settings: () => request<Settings>("/settings"),
  saveSettings: (s: Pick<Settings, "chat_model" | "embed_model" | "top_k" | "max_distance">) =>
    request<Settings>("/settings", json("PUT", s)),
  reindexAll: () => request<{ queued: number }>("/settings/reindex-all", { method: "POST" }),

  knowledgeBases: () => request<KnowledgeBase[]>("/knowledge-bases"),
  knowledgeBase: (id: string) => request<KnowledgeBase>(`/knowledge-bases/${id}`),
  createKnowledgeBase: (name: string, description: string) =>
    request<KnowledgeBase>("/knowledge-bases", json("POST", { name, description })),
  deleteKnowledgeBase: (id: string) => request<void>(`/knowledge-bases/${id}`, { method: "DELETE" }),

  documents: (kbId?: string) => request<Doc[]>(`/documents${kbId ? `?knowledge_base_id=${kbId}` : ""}`),
  // `asUser`: the owner reading another account's document, through the owner-only routes
  document: (id: string, asUser?: string | null) => request<Doc>(docPath(id, asUser)),
  chunks: (id: string, asUser?: string | null) => request<Chunk[]>(`${docPath(id, asUser)}/chunks`),
  /** The original uploaded file, fetched with the session token. */
  fileBytes: async (id: string, asUser?: string | null) => {
    const res = await fetch(`${API_URL}${docPath(id, asUser)}/file`, withAuth()).catch(() => {
      throw new Error(OFFLINE);
    });
    handleUnauthorized(res);
    if (!res.ok) throw new Error(`Could not load the file (${res.status})`);
    return res.arrayBuffer();
  },
  upload: (kbId: string, file: File) => {
    const form = new FormData();
    form.append("knowledge_base_id", kbId);
    form.append("file", file);
    return request<Doc>("/documents", { method: "POST", body: form });
  },
  reindex: (id: string) => request<Doc>(`/documents/${id}/reindex`, { method: "POST" }),
  deleteDocument: (id: string) => request<void>(`/documents/${id}`, { method: "DELETE" }),
  fileUrl: (id: string, page?: number | null, asUser?: string | null) =>
    `${API_URL}${docPath(id, asUser)}/file${page ? `#page=${page}` : ""}`,

  dbTables: () => request<DbTable[]>("/database/tables"),
  dbRows: (name: string, limit: number, offset: number) =>
    request<DbPage>(`/database/tables/${encodeURIComponent(name)}?limit=${limit}&offset=${offset}`),

  /** Your own WhatsApp agent (every user). */
  myWhatsapp: {
    status: () => request<AgentConnection>("/my/whatsapp"),
    connect: (apiKey: string) => request<AgentConnection>("/my/whatsapp", json("PUT", { api_key: apiKey })),
    disconnect: () => request<void>("/my/whatsapp", { method: "DELETE" }),
    conversations: () => request<WaConversation[]>("/my/whatsapp/conversations"),
    conversation: (id: string) => request<WaConversationDetail>(`/my/whatsapp/conversations/${id}`),
  },
  whatsapp: {
    config: () => request<WhatsAppConfig>("/whatsapp/config"),
    saveConfig: (values: WhatsAppConfigUpdate) => request<WhatsAppConfig>("/whatsapp/config", json("PUT", values)),
    checkAgent: () => request<AgentPoll>("/whatsapp/agent/check", { method: "POST" }),
    conversations: () => request<WaConversation[]>("/whatsapp/conversations"),
    conversation: (id: string) => request<WaConversationDetail>(`/whatsapp/conversations/${id}`),
    reply: (id: string, text: string) =>
      request<WaConversationDetail>(`/whatsapp/conversations/${id}/reply`, json("POST", { text })),
    setStatus: (id: string, status: WaStatus) =>
      request<WaConversationDetail>(`/whatsapp/conversations/${id}/status`, json("POST", { status })),
    test: (message: string, history: { role: string; content: string }[], lastKind: string | null) =>
      request<WaTestReply>("/whatsapp/test", json("POST", { message, history, last_kind: lastKind })),
    analytics: (days: number) => request<WaAnalytics>(`/whatsapp/analytics?days=${days}`),
  },

  conversations: () => request<Conversation[]>("/conversations"),
  conversation: (id: string) => request<Conversation & { messages: Message[] }>(`/conversations/${id}`),
  deleteConversation: (id: string) => request<void>(`/conversations/${id}`, { method: "DELETE" }),

  /** The owner's read-only view of any account. */
  accounts: {
    list: () => request<AccountRow[]>("/admin/users"),
    get: (id: string) => request<AccountDetail>(`/admin/users/${id}`),
    knowledgeBases: (id: string) => request<KnowledgeBase[]>(`/admin/users/${id}/knowledge-bases`),
    documents: (id: string) => request<Doc[]>(`/admin/users/${id}/documents`),
    conversations: (id: string) => request<Conversation[]>(`/admin/users/${id}/conversations`),
    conversation: (id: string, convId: string) =>
      request<Conversation & { messages: Message[] }>(`/admin/users/${id}/conversations/${convId}`),
    whatsapp: (id: string) => request<WaConversation[]>(`/admin/users/${id}/whatsapp`),
    whatsappChat: (id: string, convId: string) => request<WaConversationDetail>(`/admin/users/${id}/whatsapp/${convId}`),
  },
};

const docPath = (id: string, asUser?: string | null) => `${asUser ? `/admin/users/${asUser}` : ""}/documents/${id}`;

export type ChatEvent =
  | { type: "conversation"; conversation_id: string }
  | { type: "sources"; sources: Source[] }
  | { type: "token"; content: string }
  | { type: "done"; message_id: string }
  | { type: "error"; message: string };

/** POST /chat and call onEvent for each newline-delimited JSON event as it streams in. */
export async function streamChat(
  body: { question: string; conversation_id?: string | null; knowledge_base_ids: string[] },
  onEvent: (e: ChatEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/chat`, withAuth({ ...json("POST", body), signal }));
  } catch (e) {
    if ((e as Error).name === "AbortError") return;
    throw new Error(OFFLINE);
  }
  if (!res.ok || !res.body) {
    handleUnauthorized(res);
    const detail = (await res.json().catch(() => null))?.detail;
    throw new Error(typeof detail === "string" ? detail : `Chat failed (${res.status})`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) if (line.trim()) onEvent(JSON.parse(line));
    }
  } catch (e) {
    if ((e as Error).name !== "AbortError") throw e;
  }
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function timeAgo(iso: string): string {
  // SQLite drops the timezone; the backend stores UTC.
  const date = new Date(/[zZ]|[+-]\d\d:\d\d$/.test(iso) ? iso : `${iso}Z`);
  const s = Math.round((Date.now() - date.getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`;
  return date.toLocaleDateString();
}

/**
 * Props for a link to a document. PDFs open in the in-app viewer (new tab) at `page`, with the
 * passage `chunkId` highlighted; other files open as they are.
 */
export function documentLink(
  id: string,
  filename: string,
  page?: number | null,
  chunkId?: string | null,
  text?: string,
  asUser?: string | null,
) {
  if (!/\.pdf$/i.test(filename)) return fileLink(id, page, asUser);
  const query = new URLSearchParams({ doc: id });
  if (asUser) query.set("user", asUser);
  if (page) query.set("page", String(page));
  if (chunkId) query.set("chunk", chunkId);
  // The cited text, for when re-indexing has replaced the chunk: too long for the URL, so it goes via storage.
  const remember = () => {
    if (chunkId && text) localStorage.setItem(PASSAGE_KEY, JSON.stringify({ chunk: chunkId, text }));
  };
  return { href: `/viewer?${query}`, target: "_blank", rel: "noopener", onClick: remember, onAuxClick: remember };
}

export const PASSAGE_KEY = "cortexai:passage";

/** The text documentLink stored for this chunk id, if any. */
export function rememberedPassage(chunkId: string): string | null {
  try {
    const saved = JSON.parse(localStorage.getItem(PASSAGE_KEY) ?? "null");
    return saved?.chunk === chunkId ? saved.text : null;
  } catch {
    return null;
  }
}

/**
 * Props for a link that opens an uploaded file in a new tab. A plain link can't send the session token,
 * so the file is fetched with it and shown from memory.
 */
export function fileLink(id: string, page?: number | null, asUser?: string | null) {
  return {
    href: api.fileUrl(id, page, asUser),
    onClick: async (e: { preventDefault: () => void }) => {
      e.preventDefault();
      const tab = window.open("", "_blank"); // open now, while the click still counts, or popups are blocked
      try {
        const res = await fetch(`${API_URL}${docPath(id, asUser)}/file`, withAuth());
        if (!res.ok) throw new Error(`Could not open the file (${res.status})`);
        const url = URL.createObjectURL(await res.blob());
        if (tab) tab.location.href = url + (page ? `#page=${page}` : "");
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } catch (err) {
        tab?.close();
        alert((err as Error).message);
      }
    },
  };
}
