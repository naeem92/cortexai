"use client";

import { AlertTriangle, Check, Library } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { EmptyState, ErrorBanner, Field, Section, Spinner } from "@/components/ui";
import { api, type KnowledgeBase, type WhatsAppConfig } from "@/lib/api";
import { WaText } from "./bubble";
import { isConnected, type GoTo } from "./shared";

type Form = Pick<
  WhatsAppConfig,
  "enabled" | "agent_name" | "welcome_message" | "knowledge_base_ids" | "handover_keywords" | "handover_message" | "handover_on_not_found"
>;

export function AgentTab({
  config,
  kbs,
  onSaved,
  goTo,
}: {
  config: WhatsAppConfig;
  kbs: KnowledgeBase[];
  onSaved: (c: WhatsAppConfig) => void;
  goTo: GoTo;
}) {
  const [form, setForm] = useState<Form>({
    enabled: config.enabled,
    agent_name: config.agent_name,
    welcome_message: config.welcome_message,
    // Drop knowledge bases deleted since they were chosen.
    knowledge_base_ids: config.knowledge_base_ids.filter((id) => kbs.some((k) => k.id === id)),
    handover_keywords: config.handover_keywords,
    handover_message: config.handover_message,
    handover_on_not_found: config.handover_on_not_found,
  });
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setSaved(false);
  };
  const toggleKb = (id: string) =>
    set("knowledge_base_ids", form.knowledge_base_ids.includes(id) ? form.knowledge_base_ids.filter((k) => k !== id) : [...form.knowledge_base_ids, id]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSaved(await api.whatsapp.saveConfig(form));
      setSaved(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const firstKeyword = form.handover_keywords.split(",")[0]?.trim();

  return (
    <form onSubmit={save} className="grid gap-6 lg:grid-cols-5">
      <div className="space-y-6 lg:col-span-3">
        {error && <ErrorBanner message={error} onClose={() => setError(null)} />}
        {!isConnected(config) && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>
              WhatsApp isn&apos;t connected yet. You can set up the agent now and{" "}
              <button type="button" className="font-medium underline" onClick={() => goTo("connection")}>
                connect it
              </button>{" "}
              afterwards.
            </span>
          </div>
        )}

        <div className="card divide-y divide-neutral-100">
          <div className="flex items-center justify-between gap-4 px-4 py-5 sm:px-6">
            <div>
              <h2 className="text-sm font-semibold text-neutral-900">Reply automatically</h2>
              <p className="text-xs text-neutral-500">When off, incoming messages are ignored and nothing is sent.</p>
            </div>
            <Switch checked={form.enabled} onChange={(v) => set("enabled", v)} label="Reply automatically" />
          </div>

          <Section title="Knowledge" hint="The agent searches only the knowledge bases ticked here. Whoever chats with your WhatsApp agent can ask about them.">
            {kbs.length === 0 ? (
              <EmptyState icon={<Library className="size-5" />} title="No knowledge bases yet">
                <Link href="/knowledge" className="font-medium text-brand-700 hover:underline">
                  Create one and upload documents
                </Link>{" "}
                first.
              </EmptyState>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                {kbs.map((kb) => {
                  const on = form.knowledge_base_ids.includes(kb.id);
                  return (
                    <label
                      key={kb.id}
                      className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition ${
                        on ? "border-brand-300 bg-brand-50/60 ring-1 ring-brand-200" : "border-neutral-200 hover:border-neutral-300 hover:bg-neutral-50"
                      }`}
                    >
                      <input type="checkbox" checked={on} onChange={() => toggleKb(kb.id)} className="mt-0.5 size-4 accent-brand-600" />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-neutral-800">{kb.name}</span>
                        <span className="block text-xs text-neutral-500">
                          {kb.indexed_count} of {kb.document_count} document{kb.document_count === 1 ? "" : "s"} indexed
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
            {kbs.length > 0 && form.knowledge_base_ids.length === 0 && (
              <p className="flex items-center gap-1.5 text-xs text-amber-700">
                <AlertTriangle className="size-3.5" /> Tick at least one: until then the agent replies that it isn&apos;t set up yet.
              </p>
            )}
          </Section>

          <Section title="Personality">
            <Field label="Agent name">
              <input className="input" value={form.agent_name} maxLength={80} required onChange={(e) => set("agent_name", e.target.value)} />
            </Field>
            <Field label="Welcome message" help="Sent on a contact's first message and when they say hello. {name} becomes the agent name.">
              <textarea
                className="input min-h-20 resize-y"
                value={form.welcome_message}
                maxLength={1000}
                required
                onChange={(e) => set("welcome_message", e.target.value)}
              />
            </Field>
          </Section>

          <Section title="Human handover" hint="When a contact is handed over, the AI stops replying to them until you hand the chat back.">
            <Field label="Handover words" help='Comma-separated. "human" also matches "Can I talk to a human please?", but not questions that just mention the word.'>
              <input className="input" value={form.handover_keywords} maxLength={300} onChange={(e) => set("handover_keywords", e.target.value)} />
            </Field>
            <Field label="Handover message">
              <textarea
                className="input min-h-16 resize-y"
                value={form.handover_message}
                maxLength={1000}
                required
                onChange={(e) => set("handover_message", e.target.value)}
              />
            </Field>
            <label className="flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={form.handover_on_not_found}
                onChange={(e) => set("handover_on_not_found", e.target.checked)}
                className="mt-0.5 size-4 accent-brand-600"
              />
              <span className="text-sm text-neutral-700">
                Hand over after two unanswered questions in a row
                <span className="block text-xs text-neutral-500">When the documents don&apos;t contain the answer twice running.</span>
              </span>
            </label>
          </Section>

          <div className="flex items-center justify-end gap-3 px-4 py-4 sm:px-6">
            {saved && (
              <span className="flex items-center gap-1 text-sm text-emerald-700" role="status">
                <Check className="size-4" /> Saved
              </span>
            )}
            <button className="btn btn-primary" disabled={busy}>
              {busy && <Spinner className="size-4 text-white/80" />}
              {busy ? "Saving…" : "Save agent"}
            </button>
          </div>
        </div>
      </div>

      <aside className="lg:col-span-2">
        <div className="card sticky top-6 overflow-hidden">
          <div className="border-b border-neutral-100 px-5 py-3 text-sm font-semibold text-neutral-900">Preview</div>
          <div className="space-y-2 bg-[#efeae2] p-4 text-sm">
            <PreviewBubble mine={false} text="Hi" />
            <PreviewBubble mine text={form.welcome_message.replace("{name}", form.agent_name || "Assistant")} />
            {firstKeyword && <PreviewBubble mine={false} text={`Talk to a ${firstKeyword}`} />}
            <PreviewBubble mine text={form.handover_message} />
          </div>
          <div className="px-5 py-3 text-xs text-neutral-500">
            Try real questions in the{" "}
            <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => goTo("test")}>
              Test tab
            </button>
            . Save first.
          </div>
        </div>
      </aside>
    </form>
  );
}

function PreviewBubble({ mine, text }: { mine: boolean; text: string }) {
  return (
    <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[85%] rounded-xl px-3 py-1.5 break-words shadow-sm ${mine ? "rounded-br-sm bg-[#d9fdd3]" : "rounded-bl-sm bg-white"}`}>
        <WaText text={text || " "} />
      </div>
    </div>
  );
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 ${
        checked ? "bg-emerald-500" : "bg-neutral-300"
      }`}
    >
      <span className={`inline-block size-5 rounded-full bg-white shadow transition-transform ${checked ? "translate-x-5.5" : "translate-x-0.5"}`} />
    </button>
  );
}
