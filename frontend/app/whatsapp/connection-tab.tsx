"use client";

import { Bot, CheckCircle2, Circle, PlugZap, XCircle } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Spinner } from "@/components/ui";
import { API_URL, api, timeAgo, type AgentPoll, type WhatsAppConfig } from "@/lib/api";
import type { GoTo } from "./shared";

/** Your own WhatsApp agent (Settings > Agents). Its key lives in the server's environment, never in this page. */
export function ConnectionTab({ config, goTo }: { config: WhatsAppConfig; goTo: GoTo }) {
  const [poll, setPoll] = useState<AgentPoll | "checking" | null>(config.agent_last_poll);
  const local = /localhost|127\.0\.0\.1/.test(API_URL);
  const answering = config.enabled && config.knowledge_base_ids.length > 0;
  const fetching = local || config.agent_poll_secret_set;
  const ready = config.agent_key_set && answering && fetching;

  async function check() {
    setPoll("checking");
    setPoll(
      await api.whatsapp.checkAgent().catch((e: Error) => ({
        at: new Date().toISOString(),
        ok: false,
        error: e.message,
        received: 0,
      })),
    );
  }

  return (
    <section className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-md bg-emerald-50 p-1.5 text-emerald-700">
          <Bot className="size-4" />
        </span>
        <h2 className="text-sm font-semibold text-neutral-900">WhatsApp agent</h2>
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${
            ready ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-amber-50 text-amber-700 ring-amber-200"
          }`}
        >
          {ready ? "Ready" : "Setup needed"}
        </span>
      </div>
      <p className="mt-2 max-w-2xl text-xs text-neutral-500">
        The agent you created in WhatsApp (Settings → Agents), connected through its Agent API key. It answers from your documents
        with sources, and you can take over any chat from Conversations. WhatsApp only lets the agent&apos;s creator chat with it.
      </p>

      <div className="mt-5 grid gap-6 md:grid-cols-2">
        <ol className="space-y-3">
          <Step done={config.agent_key_set} title="API key on the server">
            {config.agent_key_set ? (
              "Read from WHATSAPP_AGENT_API_KEY. It's never shown here."
            ) : (
              <>
                In WhatsApp, open your agent → Chat info → View API key, put it in <span className="font-mono">backend/.env</span>{" "}
                as <span className="font-mono">WHATSAPP_AGENT_API_KEY</span>, then restart the backend. Never paste it in a page
                or chat.
              </>
            )}
          </Step>
          <Step done={answering} title="Agent switched on, with knowledge">
            {answering ? (
              `Answers from ${config.knowledge_base_ids.length} knowledge base${config.knowledge_base_ids.length === 1 ? "" : "s"}.`
            ) : (
              <>
                {!config.enabled ? "Turn on Reply automatically" : "Tick at least one knowledge base"} on the{" "}
                <button className="font-medium text-brand-700 hover:underline" onClick={() => goTo("agent")}>
                  Agent tab
                </button>
                .
              </>
            )}
          </Step>
          <Step done={fetching} title="Fetching new messages">
            {local ? (
              "On this computer: message your agent in WhatsApp, then click Check now. Once deployed, a schedule does this every 30 seconds."
            ) : config.agent_poll_secret_set ? (
              "Every 30 seconds, by the Supabase schedule."
            ) : (
              <>
                Add <span className="font-mono">WHATSAPP_POLL_SECRET</span> on the server and create the schedule.
              </>
            )}
          </Step>
        </ol>

        <div>
          <button className="btn btn-secondary w-full" onClick={check} disabled={!config.agent_key_set || poll === "checking"}>
            {poll === "checking" ? <Spinner className="size-4" /> : <PlugZap className="size-4" />}
            {poll === "checking" ? "Checking…" : "Check now"}
          </button>
          <p className="mt-1.5 text-center text-xs text-neutral-500">Fetches waiting messages and answers them.</p>
          {poll && poll !== "checking" && (
            <div
              role="status"
              className={`mt-3 animate-fade-in rounded-lg border px-3 py-2.5 text-xs ${
                poll.ok ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-rose-200 bg-rose-50 text-rose-800"
              }`}
            >
              <div className="flex items-center gap-1.5 font-medium">
                {poll.ok ? <CheckCircle2 className="size-3.5 text-emerald-600" /> : <XCircle className="size-3.5" />}
                {poll.ok ? "Key works" : "Not working"}
                <span className="font-normal opacity-70">· {timeAgo(poll.at)}</span>
              </div>
              <div className="mt-0.5 break-words">
                {poll.ok
                  ? poll.received
                    ? `${poll.received} new message${poll.received === 1 ? "" : "s"}${config.enabled ? " answered. See Conversations." : " skipped: the agent is switched off."}`
                    : "No new messages."
                  : poll.error}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function Step({ done, title, children }: { done: boolean; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      {done ? (
        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
      ) : (
        <Circle className="mt-0.5 size-4 shrink-0 text-neutral-300" />
      )}
      <div className="min-w-0">
        <div className="text-sm font-medium text-neutral-800">{title}</div>
        <div className="text-xs text-neutral-500">{children}</div>
      </div>
    </li>
  );
}
