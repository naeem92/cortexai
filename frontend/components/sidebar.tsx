"use client";

import { BrainCircuit, Database, LayoutDashboard, Library, LogOut, MessagesSquare, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { api, auth, type Health } from "@/lib/api";

const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/knowledge", label: "Knowledge", icon: Library },
  { href: "/chat", label: "Chat", icon: MessagesSquare },
  { href: "/database", label: "Database", icon: Database },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function Sidebar() {
  const pathname = usePathname();
  return pathname === "/login" ? null : <Navigation pathname={pathname} />;
}

function Navigation({ pathname }: { pathname: string }) {
  const router = useRouter();
  const signedIn = useSyncExternalStore(
    () => () => {},
    () => !!auth.get(),
    () => false, // server render: localStorage is browser-only
  );
  const [health, setHealth] = useState<Health | null | "offline">(null);

  useEffect(() => {
    const load = () => api.health().then(setHealth).catch(() => setHealth("offline"));
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, []);

  const ready = health && health !== "offline" && health.chat_model_ready && health.embed_model_ready;
  const statusText =
    health === null
      ? "Checking…"
      : health === "offline"
        ? "Backend offline"
        : !health.runtime.reachable
          ? health.provider === "gemini"
            ? "Gemini not connected"
            : "Ollama not running"
          : ready
            ? health.provider === "gemini"
              ? "Gemini ready"
              : "Local models ready"
            : "Models missing";

  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-slate-800 bg-slate-950 text-slate-300">
      <div className="flex items-center gap-2.5 px-5 py-5">
        <div className="rounded-lg bg-gradient-to-br from-brand-500 to-violet-500 p-1.5 text-white">
          <BrainCircuit className="size-5" />
        </div>
        <div>
          <div className="text-sm font-semibold tracking-tight text-white">CortexAI</div>
          <div className="text-[11px] text-slate-500">Private knowledge assistant</div>
        </div>
      </div>
      <nav className="flex-1 space-y-0.5 px-3 py-2">
        {NAV.map(({ href, label, icon: Icon }) => {
          const active = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link
              key={href}
              href={href}
              className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                active ? "bg-slate-800 text-white" : "hover:bg-slate-900 hover:text-white"
              }`}
            >
              <Icon className="size-4" />
              {label}
            </Link>
          );
        })}
      </nav>
      <Link href="/settings" className="m-3 rounded-lg border border-slate-800 px-3 py-2.5 text-xs hover:bg-slate-900">
        <div className="flex items-center gap-2">
          <span
            className={`size-2 rounded-full ${ready ? "bg-emerald-400" : health === null ? "bg-slate-500" : "bg-amber-400"}`}
          />
          <span className="text-slate-200">{statusText}</span>
        </div>
        {health && health !== "offline" && (
          <div className="mt-1 truncate pl-4 text-slate-500">{health.chat_model}</div>
        )}
      </Link>
      {signedIn && (
        <button
          type="button"
          onClick={() => {
            auth.clear();
            router.push("/login");
          }}
          className="mx-3 mb-3 flex items-center gap-2 rounded-lg px-3 py-2 text-xs text-slate-400 hover:bg-slate-900 hover:text-white"
        >
          <LogOut className="size-3.5" />
          Sign out
        </button>
      )}
    </aside>
  );
}
