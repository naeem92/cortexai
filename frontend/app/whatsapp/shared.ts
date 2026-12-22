import type { WhatsAppConfig } from "@/lib/api";

export type Tab = "conversations" | "agent" | "test" | "analytics" | "connection";
export type GoTo = (tab: Tab) => void;

/** The server has the agent's API key, so it can receive and send WhatsApp messages. */
export const isConnected = (c: WhatsAppConfig) => c.agent_key_set;
