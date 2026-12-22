"use client";

import { BarChart3, FlaskConical, Inbox, Plug, SlidersHorizontal } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { ErrorBanner, Loading, PageHeader, Skeleton } from "@/components/ui";
import { api, auth, parseUser, USER_EVENT, type KnowledgeBase, type WaConversation, type WhatsAppConfig } from "@/lib/api";
import { AgentTab } from "./agent-tab";
import { AnalyticsTab } from "./analytics-tab";
import { ConnectionTab } from "./connection-tab";
import { ConversationsTab } from "./conversations-tab";
import { MyWhatsApp } from "./my-whatsapp";
import { isConnected, type Tab } from "./shared";
import { TestTab } from "./test-tab";

const TABS: { id: Tab; label: string; icon: typeof Inbox }[] = [
  { id: "conversations", label: "Conversations", icon: Inbox },
  { id: "agent", label: "Agent", icon: SlidersHorizontal },
  { id: "test", label: "Test", icon: FlaskConical },
  { id: "analytics", label: "Analytics", icon: BarChart3 },
  { id: "connection", label: "Connection", icon: Plug },
];

const subscribeUser = (fn: () => void) => {
  window.addEventListener(USER_EVENT, fn);
  return () => window.removeEventListener(USER_EVENT, fn);
};

/** The owner manages the server's agent; every other user connects their own private assistant. */
export default function WhatsAppPage() {
  const user = parseUser(useSyncExternalStore(subscribeUser, auth.userCookie, () => null));
  if (!user) return null;
  return user.is_admin ? <OwnerWhatsApp /> : <MyWhatsApp />;
}

function OwnerWhatsApp() {
  const [config, setConfig] = useState<WhatsAppConfig | null>(null);
  const [kbs, setKbs] = useState<KnowledgeBase[]>([]);
  const [convs, setConvs] = useState<WaConversation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab | null>(null);

  useEffect(() => {
    Promise.all([api.whatsapp.config(), api.knowledgeBases()])
      .then(([c, k]) => {
        setConfig(c);
        setKbs(k);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  const loadConvs = useCallback(
    () =>
      api.whatsapp
        .conversations()
        .then(setConvs)
        .catch(() => {}),
    [],
  );
  const current: Tab = tab ?? (config && !isConnected(config) ? "connection" : "conversations");
  useEffect(() => {
    loadConvs();
    const t = setInterval(loadConvs, current === "conversations" ? 5000 : 15000); // new messages arrive with each poll of the Agent API
    return () => clearInterval(t);
  }, [loadConvs, current]);

  const waiting = convs?.filter((c) => c.status === "needs_human").length ?? 0;

  return (
    <div className="page">
      <PageHeader
        title="WhatsApp Agent"
        description="Answers WhatsApp messages from the knowledge bases you choose, with sources. Your team can take over any chat."
        actions={config && <AgentState config={config} />}
      />
      {error && <ErrorBanner message={error} onClose={() => setError(null)} />}

      {!config && !error && (
        <Loading label="Loading WhatsApp settings" className="space-y-4">
          <Skeleton className="h-10 w-full max-w-lg" />
          <Skeleton className="h-64 w-full" />
        </Loading>
      )}

      {config && (
        <>
          <div role="tablist" aria-label="WhatsApp agent" className="-mx-4 mb-6 overflow-x-auto px-4 sm:mx-0 sm:px-0">
            <div className="inline-flex min-w-full gap-1 border-b border-neutral-200 sm:min-w-0">
              {TABS.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  role="tab"
                  aria-selected={current === id}
                  onClick={() => setTab(id)}
                  className={`-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${
                    current === id
                      ? "rounded-t-lg border-neutral-800 bg-neutral-100 text-neutral-900"
                      : "rounded-t-lg border-transparent text-neutral-500 hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-800"
                  }`}
                >
                  <Icon className="size-4" />
                  {label}
                  {id === "conversations" && waiting > 0 && (
                    <span
                      className="rounded-full bg-neutral-800 px-1.5 text-[11px] leading-4 font-semibold text-white"
                      title={`${waiting} waiting for a person`}
                    >
                      {waiting}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>

          <div className="animate-fade-in" key={current}>
            {current === "conversations" && (
              <ConversationsTab convs={convs} reload={loadConvs} onError={setError} goTo={setTab} config={config} />
            )}
            {current === "agent" && <AgentTab config={config} kbs={kbs} onSaved={setConfig} goTo={setTab} />}
            {current === "test" && <TestTab config={config} goTo={setTab} />}
            {current === "analytics" && <AnalyticsTab />}
            {current === "connection" && <ConnectionTab config={config} goTo={setTab} />}
          </div>
        </>
      )}
    </div>
  );
}

function AgentState({ config }: { config: WhatsAppConfig }) {
  const [label, tone] = !isConnected(config)
    ? ["Not connected", "bg-neutral-100 text-neutral-600 ring-neutral-200"]
    : !config.enabled
      ? ["Paused", "bg-amber-50 text-amber-700 ring-amber-200"]
      : config.knowledge_base_ids.length === 0
        ? ["No knowledge base", "bg-amber-50 text-amber-700 ring-amber-200"]
        : ["Live", "bg-emerald-50 text-emerald-700 ring-emerald-200"];
  return (
    <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-medium ring-1 ${tone}`}>
      <span className={`size-2 rounded-full ${label === "Live" ? "animate-pulse bg-emerald-500" : "bg-current opacity-60"}`} />
      {label}
    </span>
  );
}
