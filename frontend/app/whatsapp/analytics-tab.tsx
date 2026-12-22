"use client";

import { Clock, MessageCircle, UserRound, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { ErrorBanner, Loading, Skeleton } from "@/components/ui";
import { api, type WaAnalytics } from "@/lib/api";

const RANGES = [7, 14, 30];

// Reply outcomes, in reading order. Errors and undelivered replies are one row: both mean the contact got no answer.
const OUTCOMES: { label: string; kinds: string[] }[] = [
  { label: "Answered from documents", kinds: ["answer"] },
  { label: "Not found in documents", kinds: ["not_found"] },
  { label: "Handed to a human", kinds: ["handover"] },
  { label: "Replies from your team", kinds: ["staff"] },
  { label: "Welcome messages", kinds: ["welcome"] },
  { label: "Errors or not delivered", kinds: ["error", "send_failed"] },
  { label: "Other (unsupported, not set up)", kinds: ["unsupported", "not_configured"] },
];

const day = (iso: string, opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, opts);

export function AnalyticsTab() {
  const [days, setDays] = useState(14);
  const [data, setData] = useState<WaAnalytics | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api.whatsapp
      .analytics(days)
      .then((d) => live && setData(d))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [days]);

  const loading = !data || data.days !== days;

  return (
    <div className="space-y-6">
      {error && <ErrorBanner message={error} onClose={() => setError(null)} />}
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-neutral-900">Last {days} days</h2>
        <div className="inline-flex rounded-lg bg-neutral-100 p-0.5" role="group" aria-label="Time range">
          {RANGES.map((r) => (
            <button
              key={r}
              onClick={() => setDays(r)}
              aria-pressed={days === r}
              className={`rounded-md px-3 py-1 text-xs font-medium transition ${
                days === r ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-500 hover:text-neutral-800"
              }`}
            >
              {r} days
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <Loading label="Loading analytics" className="space-y-6">
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-24 w-full rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-64 w-full rounded-xl" />
        </Loading>
      ) : (
        <div className="animate-fade-in space-y-6">
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <Tile label="Messages received" value={data.inbound.toLocaleString()} icon={MessageCircle} />
            <Tile label="Contacts" value={data.contacts.toLocaleString()} icon={Users} hint={`${data.all_contacts.toLocaleString()} all time`} />
            <Tile
              label="Average reply time"
              value={data.avg_response_ms === null ? "—" : `${(data.avg_response_ms / 1000).toFixed(1)} s`}
              icon={Clock}
              hint="AI answers only"
            />
            <Tile label="Waiting for a person" value={data.needs_human.toLocaleString()} icon={UserRound} hint="Right now" />
          </div>

          <div className="grid gap-6 lg:grid-cols-5">
            <DailyChart data={data} />
            <Outcomes kinds={data.kinds} />
          </div>
        </div>
      )}
    </div>
  );
}

function Tile({ label, value, icon: Icon, hint }: { label: string; value: string; icon: typeof Clock; hint?: string }) {
  return (
    <div className="card p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2 text-neutral-500">
        <span className="truncate text-xs font-medium sm:text-sm">{label}</span>
        <span className="rounded-md bg-brand-50 p-1.5 text-brand-600">
          <Icon className="size-4" />
        </span>
      </div>
      <div className="mt-3 text-2xl font-semibold tracking-tight text-neutral-900 tabular-nums sm:text-3xl">{value}</div>
      {hint && <div className="mt-1 text-xs text-neutral-500">{hint}</div>}
    </div>
  );
}

/** Messages received per day: one series, so one colour and no legend. Hover or focus a day for its numbers. */
function DailyChart({ data }: { data: WaAnalytics }) {
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const max = Math.max(1, ...data.per_day.map((d) => d.inbound));
  const total = data.per_day.reduce((n, d) => n + d.inbound, 0);
  const hovered = active === null ? null : data.per_day[active];

  return (
    <section className="card p-5 lg:col-span-3">
      <header className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold text-neutral-900">Messages received per day</h3>
        <button className="text-xs font-medium text-brand-700 hover:underline" onClick={() => setTable((t) => !t)}>
          {table ? "Show chart" : "Show table"}
        </button>
      </header>

      {table ? (
        <div className="mt-4 max-h-64 overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-white text-left text-xs text-neutral-500">
              <tr>
                <th className="py-1.5 font-medium">Day</th>
                <th className="py-1.5 text-right font-medium">Received</th>
                <th className="py-1.5 text-right font-medium">Replies sent</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 tabular-nums">
              {data.per_day.map((d) => (
                <tr key={d.date}>
                  <td className="py-1.5 text-neutral-700">{day(d.date, { weekday: "short", month: "short", day: "numeric" })}</td>
                  <td className="py-1.5 text-right text-neutral-900">{d.inbound}</td>
                  <td className="py-1.5 text-right text-neutral-600">{d.replies}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : total === 0 ? (
        <p className="flex h-48 items-center justify-center text-sm text-neutral-500">No messages in this period yet.</p>
      ) : (
        <div className="relative mt-6">
          {hovered && active !== null && (
            <div
              role="status"
              className="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 -translate-y-full rounded-lg bg-neutral-800 px-3 py-2 text-xs whitespace-nowrap text-white shadow-lg"
              style={{ left: `${((active + 0.5) / data.per_day.length) * 100}%` }}
            >
              <div className="font-medium">{day(hovered.date, { weekday: "short", month: "short", day: "numeric" })}</div>
              <div className="tabular-nums text-neutral-300">
                {hovered.inbound} received · {hovered.replies} replies
              </div>
            </div>
          )}
          <div className="flex h-48 items-end gap-0.5 border-b border-neutral-200" onMouseLeave={() => setActive(null)}>
            {data.per_day.map((d, i) => (
              <button
                key={d.date}
                className="group flex h-full min-w-0 flex-1 items-end focus:outline-none"
                onMouseEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                aria-label={`${day(d.date)}: ${d.inbound} received, ${d.replies} replies`}
              >
                <span
                  className={`w-full rounded-t transition-colors ${active === i ? "bg-brand-700" : "bg-brand-500"} group-focus-visible:ring-2 group-focus-visible:ring-brand-300`}
                  style={{ height: d.inbound ? `max(3px, ${(d.inbound / max) * 100}%)` : 0 }}
                />
              </button>
            ))}
          </div>
          <div className="mt-1.5 flex justify-between text-[11px] text-neutral-400">
            <span>{day(data.per_day[0].date)}</span>
            <span className="tabular-nums">peak {max}</span>
            <span>{day(data.per_day[data.per_day.length - 1].date)}</span>
          </div>
        </div>
      )}
    </section>
  );
}

function Outcomes({ kinds }: { kinds: Record<string, number> }) {
  const rows = OUTCOMES.map((o) => ({ label: o.label, value: o.kinds.reduce((n, k) => n + (kinds[k] ?? 0), 0) }));
  const total = rows.reduce((n, r) => n + r.value, 0);
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <section className="card p-5 lg:col-span-2">
      <h3 className="text-sm font-semibold text-neutral-900">Replies by outcome</h3>
      {total === 0 ? (
        <p className="flex h-48 items-center justify-center text-sm text-neutral-500">No replies in this period yet.</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {rows.map((r) => (
            <li key={r.label} title={`${r.label}: ${r.value} (${Math.round((r.value / total) * 100)}%)`}>
              <div className="flex justify-between gap-3 text-xs">
                <span className="truncate text-neutral-600">{r.label}</span>
                <span className="shrink-0 font-medium text-neutral-900 tabular-nums">
                  {r.value} <span className="font-normal text-neutral-400">· {Math.round((r.value / total) * 100)}%</span>
                </span>
              </div>
              <div className="mt-1 h-2 rounded-full bg-neutral-100">
                <div className="h-2 rounded-full bg-brand-500 transition-all" style={{ width: `${(r.value / max) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
