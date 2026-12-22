"use client";

import { BrainCircuit, Database, LayoutDashboard, Library, LogOut, Menu, MessageCircle, MessagesSquare, Settings, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { api, auth, type Health } from "@/lib/api";

const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/knowledge", label: "Knowledge", icon: Library },
  { href: "/chat", label: "Chat", icon: MessagesSquare },
  { href: "/whatsapp", label: "WhatsApp", icon: MessageCircle },
  { href: "/database", label: "Database", icon: Database },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function Sidebar() {
  const pathname = usePathname();
  // Login and the full-screen document viewer have no sidebar.
  return pathname === "/login" || pathname === "/viewer" ? null : <Navigation pathname={pathname} />;
}

function Navigation({ pathname }: { pathname: string }) {
  const router = useRouter();
  const signedIn = useSyncExternalStore(
    () => () => {},
    () => !!auth.get(),
    () => false, // server render: localStorage is browser-only
  );
  const [health, setHealth] = useState<Health | null | "offline">(null);
  const [open, setOpen] = useState(false); // navigation drawer on small screens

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

  const brand = (
    <div className="flex items-center gap-2.5">
      <div className="rounded-lg bg-gradient-to-br from-brand-500 to-violet-500 p-1.5 text-white shadow-lg shadow-brand-500/20">
        <BrainCircuit className="size-5" />
      </div>
      <div>
        <div className="text-sm font-semibold tracking-tight text-white">CortexAI</div>
        <div className="text-[11px] text-slate-500">Private knowledge assistant</div>
      </div>
    </div>
  );
  const close = () => setOpen(false);

  return (
    <>
      {/* Phones and tablets: a top bar; the navigation slides in from the left */}
      <div className="flex h-14 shrink-0 items-center gap-3 border-b border-slate-800 bg-slate-950 px-3 lg:hidden">
        <button
          className="rounded-lg p-2 text-slate-300 transition hover:bg-slate-800 hover:text-white"
          onClick={() => setOpen(true)}
          aria-label="Open menu"
          aria-expanded={open}
        >
          <Menu className="size-5" />
        </button>
        {brand}
        <span
          className={`ml-auto size-2 rounded-full ${ready ? "bg-emerald-400" : health === null ? "animate-pulse bg-slate-500" : "bg-amber-400"}`}
          title={statusText}
        />
      </div>
      {open && <div className="fixed inset-0 z-40 animate-fade-in bg-slate-950/50 lg:hidden" onClick={close} />}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 shrink-0 flex-col border-r border-slate-800 bg-slate-950 text-slate-300 lg:static lg:z-auto lg:w-60 ${
          open ? "flex animate-slide-in-left" : "hidden lg:flex"
        }`}
        onKeyDown={(e) => e.key === "Escape" && close()}
      >
        <div className="flex items-center justify-between px-5 py-5">
          {brand}
          <button
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white lg:hidden"
            onClick={close}
            aria-label="Close menu"
          >
            <X className="size-5" />
          </button>
        </div>
        <nav className="flex-1 space-y-0.5 px-3 py-2">
          {NAV.map(({ href, label, icon: Icon }) => {
            const active = pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link
                key={href}
                href={href}
                onClick={close}
                aria-current={active ? "page" : undefined}
                className={`group relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-150 ${
                  active ? "bg-slate-800/80 text-white" : "hover:bg-slate-900 hover:text-white"
                }`}
              >
                {active && <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-brand-500" />}
                <Icon className={`size-4 transition-colors ${active ? "text-brand-400" : "text-slate-500 group-hover:text-slate-300"}`} />
                {label}
              </Link>
            );
          })}
        </nav>
        <Link
          href="/settings"
          onClick={close}
          className="m-3 rounded-lg border border-slate-800 px-3 py-2.5 text-xs transition-colors hover:border-slate-700 hover:bg-slate-900"
        >
          <div className="flex items-center gap-2">
            <span
              className={`size-2 rounded-full ${ready ? "bg-emerald-400" : health === null ? "animate-pulse bg-slate-500" : "bg-amber-400"}`}
            />
            <span className="text-slate-200">{statusText}</span>
          </div>
          {health === null ? (
            <div className="skeleton mt-1.5 ml-4 h-3 w-28 bg-slate-800" />
          ) : (
            health !== "offline" && <div className="mt-1 truncate pl-4 text-slate-500">{health.chat_model}</div>
          )}
        </Link>
        {signedIn && (
          <button
            type="button"
            onClick={() => {
              auth.clear();
              router.push("/login");
            }}
            className="mx-3 mb-3 flex items-center gap-2 rounded-lg px-3 py-2 text-xs text-slate-400 transition-colors hover:bg-slate-900 hover:text-white"
          >
            <LogOut className="size-3.5" />
            Sign out
          </button>
        )}
    </aside>
    </>
  );
}
