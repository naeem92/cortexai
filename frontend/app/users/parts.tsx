/** Small pieces shared by the Users list and a user's account page. */

import type { AgentConnection } from "@/lib/api";

export function Avatar({ name, large = false }: { name: string; large?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-violet-500 font-semibold text-white ${
        large ? "size-12 text-lg" : "size-9 text-sm"
      }`}
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

export function OwnerBadge() {
  return <span className="shrink-0 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">Owner</span>;
}

const AGENT_LOOK = {
  connected: { label: "Connected", dot: "bg-emerald-500" },
  disconnected: { label: "Not connected", dot: "bg-slate-300" },
  error: { label: "Error", dot: "bg-rose-500" },
};

/** A user's WhatsApp agent status, as the owner sees it (never the key). */
export function AgentStatus({ conn }: { conn: AgentConnection }) {
  const look = AGENT_LOOK[conn.status];
  return (
    <span className="inline-flex items-center gap-1.5 text-sm text-slate-600" title={conn.error ?? undefined}>
      <span aria-hidden="true" className={`size-2 rounded-full ${look.dot}`} />
      {look.label}
    </span>
  );
}
