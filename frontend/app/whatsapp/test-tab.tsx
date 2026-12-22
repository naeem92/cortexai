"use client";

import { AlertTriangle, FlaskConical, RotateCcw, SendHorizontal } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { TypingDots } from "@/components/ui";
import { api, type Source, type WhatsAppConfig } from "@/lib/api";
import { Bubble } from "./bubble";
import type { GoTo } from "./shared";

type Turn = { role: "user" | "assistant"; text: string; kind?: string; sources?: Source[]; ms?: number };

const SAMPLES = ["Hi", "What topics can you help with?", "Talk to a human"];

export function TestTab({ config, goTo }: { config: WhatsAppConfig; goTo: GoTo }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end", behavior: "smooth" }); // braces: newer browsers return a Promise here
  }, [turns.length, busy]);

  async function send(message: string) {
    const body = message.trim();
    if (!body || busy) return;
    const history = turns.slice(-6).map((t) => ({ role: t.role, content: t.text }));
    const lastKind = [...turns].reverse().find((t) => t.role === "assistant")?.kind ?? null;
    setTurns((t) => [...t, { role: "user", text: body }]);
    setText("");
    setBusy(true);
    const started = performance.now();
    try {
      const r = await api.whatsapp.test(body, history, lastKind);
      setTurns((t) => [...t, { role: "assistant", text: r.text, kind: r.kind, sources: r.sources, ms: performance.now() - started }]);
    } catch (e) {
      setTurns((t) => [...t, { role: "assistant", text: (e as Error).message, kind: "error" }]);
    } finally {
      setBusy(false);
    }
  }

  const handedOver = turns.some((t) => t.kind === "handover");

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <div className="card flex h-[calc(100dvh-15rem)] min-h-[28rem] flex-col overflow-hidden lg:col-span-3">
        <header className="flex items-center gap-3 border-b border-neutral-100 bg-emerald-700 px-4 py-3 text-white">
          <span className="flex size-9 items-center justify-center rounded-full bg-white/15">
            <FlaskConical className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold">{config.agent_name}</div>
            <div className="text-xs text-emerald-100">{busy ? "typing…" : "Test chat: nothing is sent to WhatsApp"}</div>
          </div>
          <button
            className="rounded-md p-1.5 text-emerald-50 transition hover:bg-white/15 disabled:opacity-40"
            onClick={() => setTurns([])}
            disabled={turns.length === 0 || busy}
            aria-label="Start over"
            title="Start over"
          >
            <RotateCcw className="size-4" />
          </button>
        </header>

        <div className="flex-1 space-y-3 overflow-y-auto bg-[#efeae2] px-3 py-4 sm:px-5">
          {turns.length === 0 && (
            <div className="mx-auto max-w-sm rounded-lg bg-amber-50/90 px-4 py-3 text-center text-xs text-amber-900 shadow-sm">
              Ask anything a customer might. Replies use your saved agent settings and knowledge bases, exactly as on WhatsApp.
            </div>
          )}
          {turns.map((t, i) => (
            <Bubble
              key={i}
              role={t.role}
              text={t.text}
              kind={t.kind === "answer" ? null : t.kind}
              sources={t.sources}
              time={t.ms ? `${(t.ms / 1000).toFixed(1)} s` : undefined}
            />
          ))}
          {busy && (
            <div className="flex justify-end">
              <div className="rounded-2xl rounded-br-md bg-emerald-100 px-4 py-3 shadow-sm" aria-label="The agent is typing">
                <TypingDots />
              </div>
            </div>
          )}
          {handedOver && !busy && (
            <p className="mx-auto max-w-sm rounded-lg bg-amber-50 px-3 py-2 text-center text-xs text-amber-800">
              On WhatsApp the AI would now stay quiet for this contact until your team hands the chat back. The test keeps answering.
            </p>
          )}
          <div ref={bottom} />
        </div>

        <form
          className="flex items-end gap-2 border-t border-neutral-100 bg-white p-3"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            send(text);
          }}
        >
          <input
            className="input flex-1"
            placeholder="Type a message"
            aria-label="Test message"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={4000}
          />
          <button className="btn btn-primary h-10" disabled={busy || !text.trim()} aria-label="Send test message">
            <SendHorizontal className="size-4" />
          </button>
        </form>
      </div>

      <aside className="space-y-6 lg:col-span-2">
        {config.knowledge_base_ids.length === 0 && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>
              No knowledge base is selected, so questions get the &ldquo;not set up&rdquo; reply.{" "}
              <button className="font-medium underline" onClick={() => goTo("agent")}>
                Choose some
              </button>
              .
            </span>
          </div>
        )}
        <section className="card p-5">
          <h2 className="text-sm font-semibold text-neutral-900">Try these</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {SAMPLES.map((s) => (
              <button key={s} className="btn btn-secondary text-xs" onClick={() => send(s)} disabled={busy}>
                {s}
              </button>
            ))}
          </div>
          <p className="mt-4 text-xs text-neutral-500">
            Each reply is labelled when it isn&apos;t a normal answer: welcome, not found, handed to a human, or busy. Sources open the
            document at the cited page.
          </p>
        </section>
      </aside>
    </div>
  );
}
