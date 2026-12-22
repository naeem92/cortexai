import { AlertCircle, Check, CheckCheck, FileText } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { documentLink, type MessageStatus, type Source } from "@/lib/api";

/** How each kind of agent reply is labelled under its bubble. */
export const KIND_LABEL: Record<string, { label: string; tone: string }> = {
  welcome: { label: "Welcome", tone: "text-neutral-500" },
  not_found: { label: "Not found", tone: "text-amber-600" },
  handover: { label: "Handed to a human", tone: "text-amber-700" },
  not_configured: { label: "No knowledge base selected", tone: "text-amber-600" },
  unsupported: { label: "Unsupported message", tone: "text-neutral-500" },
  error: { label: "Busy reply (AI error)", tone: "text-rose-600" },
  send_failed: { label: "Not delivered", tone: "text-rose-600" },
  staff: { label: "Sent by your team", tone: "text-neutral-700" },
};

const TICK: Record<MessageStatus, { label: string; className: string }> = {
  sent: { label: "Sent", className: "text-neutral-400" },
  delivered: { label: "Delivered", className: "text-neutral-400" },
  read: { label: "Read", className: "text-neutral-800" },
  failed: { label: "Not delivered", className: "text-rose-500" },
};

/** WhatsApp-style delivery ticks, with the status spelled out for screen readers and on hover. */
export function Ticks({ status }: { status: MessageStatus }) {
  const t = TICK[status];
  const Icon = status === "sent" ? Check : status === "failed" ? AlertCircle : CheckCheck;
  return (
    <span className={`inline-flex ${t.className}`} title={t.label} role="img" aria-label={t.label}>
      <Icon className="size-3.5" />
    </span>
  );
}

const TOKEN = /(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~|`[^`\n]+`)/g;

/** WhatsApp's own formatting: *bold*, _italic_, ~strike~, `code`. Rendered as React nodes, never as HTML. */
export function WaText({ text }: { text: string }) {
  return (
    <>
      {text.split("\n").map((line, i) => (
        <Fragment key={i}>
          {i > 0 && <br />}
          {line.split(TOKEN).map((part, j): ReactNode => {
            const inner = part.slice(1, -1);
            if (part.length > 2 && part.startsWith("*") && part.endsWith("*")) return <strong key={j}>{inner}</strong>;
            if (part.length > 2 && part.startsWith("_") && part.endsWith("_")) return <em key={j}>{inner}</em>;
            if (part.length > 2 && part.startsWith("~") && part.endsWith("~")) return <s key={j}>{inner}</s>;
            if (part.length > 2 && part.startsWith("`") && part.endsWith("`"))
              return <code key={j} className="rounded bg-black/5 px-1 font-mono text-[0.85em]">{inner}</code>;
            return part;
          })}
        </Fragment>
      ))}
    </>
  );
}

/** One chat bubble: the contact on the left, the agent or your team on the right, like WhatsApp. */
export function Bubble({
  role,
  text,
  kind,
  time,
  status,
  sources = [],
}: {
  role: "user" | "assistant";
  text: string;
  kind?: string | null;
  time?: string;
  status?: MessageStatus | null;
  sources?: Source[];
}) {
  const mine = role === "assistant";
  const label = kind ? KIND_LABEL[kind] : undefined;
  // Only sources the answer cites appear in its footer; list the same ones here so they can be opened.
  const cited = new Set([...text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])));
  const shown = sources.filter((s) => cited.has(s.rank));
  return (
    <div className={`flex animate-fade-in ${mine ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[85%] sm:max-w-[75%] ${mine ? "items-end" : "items-start"} flex flex-col gap-1`}>
        <div
          className={`rounded-2xl px-3.5 py-2 text-sm leading-relaxed break-words shadow-sm ${
            mine
              ? kind === "staff"
                ? "rounded-br-md bg-neutral-200 text-neutral-900"
                : "rounded-br-md bg-emerald-100 text-neutral-900"
              : "rounded-bl-md border border-neutral-200 bg-white text-neutral-800"
          }`}
        >
          <WaText text={text} />
        </div>
        {shown.length > 0 && (
          <div className="flex flex-wrap justify-end gap-1.5">
            {shown.map((s) => {
              const label = `[${s.rank}] ${s.filename}${s.page_number ? `, p. ${s.page_number}` : ""}`;
              if (!s.document_id) // the document was deleted since
                return <span key={s.rank} className="rounded-full border border-neutral-200 bg-white px-2 py-0.5 text-xs text-neutral-400">{label}</span>;
              return (
              <a
                key={s.rank}
                {...documentLink(s.document_id, s.filename, s.page_number, s.chunk_id, s.content)}
                className="inline-flex max-w-full items-center gap-1 rounded-full border border-neutral-200 bg-white px-2 py-0.5 text-xs text-neutral-600 transition hover:border-brand-300 hover:text-brand-700"
                title={`Open ${s.filename}${s.page_number ? ` at page ${s.page_number}` : ""}`}
              >
                <FileText className="size-3 shrink-0" />
                <span className="truncate">{label}</span>
              </a>
              );
            })}
          </div>
        )}
        {(label || time || status) && (
          <div className="flex items-center gap-2 px-1 text-[11px] text-neutral-400">
            {label && <span className={`font-medium ${label.tone}`}>{label.label}</span>}
            {time && <span>{time}</span>}
            {status && <Ticks status={status} />}
          </div>
        )}
      </div>
    </div>
  );
}
