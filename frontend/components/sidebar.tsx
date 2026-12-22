"use client";

import {
  BrainCircuit,
  Database,
  LayoutDashboard,
  Library,
  LogOut,
  Menu,
  MessageCircle,
  MessagesSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { api, auth, parseUser, USER_EVENT, type Health } from "@/lib/api";
import { SIDEBAR_COOKIE, shortModelName } from "@/lib/sidebar";

const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/knowledge", label: "Knowledge", icon: Library },
  { href: "/chat", label: "Chat", icon: MessagesSquare },
  { href: "/whatsapp", label: "WhatsApp", icon: MessageCircle }, // the owner's agent page, or your own agent
  // App-wide pages: only the workspace owner sees them (the backend refuses everyone else too).
  { href: "/users", label: "Users", icon: Users, admin: true },
  { href: "/database", label: "Database", icon: Database, admin: true },
  { href: "/settings", label: "Settings", icon: Settings, admin: true },
];

// The signed-in user, from the cookie set at sign-in; USER_EVENT fires whenever it changes.
const subscribeUser = (fn: () => void) => {
  window.addEventListener(USER_EVENT, fn);
  return () => window.removeEventListener(USER_EVENT, fn);
};

// Desktop collapse choice, kept in a cookie so the server renders the saved state on the first paint (no flicker).
const collapseListeners = new Set<() => void>();
const collapsedStore = {
  subscribe(fn: () => void) {
    collapseListeners.add(fn);
    return () => collapseListeners.delete(fn);
  },
  get: () => document.cookie.split("; ").includes(`${SIDEBAR_COOKIE}=collapsed`),
  set(value: boolean) {
    document.cookie = `${SIDEBAR_COOKIE}=${value ? "collapsed" : "expanded"}; path=/; max-age=31536000; samesite=lax`;
    collapseListeners.forEach((fn) => fn());
  },
};

export function Sidebar({ initialCollapsed, initialUser }: { initialCollapsed: boolean; initialUser: string | null }) {
  const pathname = usePathname();
  // Sign-in pages and the full-screen document viewer have no sidebar.
  return ["/login", "/register", "/viewer"].includes(pathname) ? null : (
    <Navigation pathname={pathname} initialCollapsed={initialCollapsed} initialUser={initialUser} />
  );
}

function Navigation({
  pathname,
  initialCollapsed,
  initialUser,
}: {
  pathname: string;
  initialCollapsed: boolean;
  initialUser: string | null;
}) {
  const user = parseUser(useSyncExternalStore(subscribeUser, auth.userCookie, () => initialUser));
  const isAdmin = !!user?.is_admin;
  const [health, setHealth] = useState<Health | null | "offline">(null);
  const [open, setOpen] = useState(false); // navigation drawer on small screens
  // The server snapshot is the cookie the layout read, so hydration matches the server HTML.
  const collapsed = useSyncExternalStore(collapsedStore.subscribe, collapsedStore.get, () => initialCollapsed);
  // Animate the width only after a click, so a reload with the sidebar collapsed doesn't visibly shrink it.
  const [animate, setAnimate] = useState(false);
  // Name tooltip for icons while collapsed (desktop only; on touch screens a tap navigates).
  // Rendered outside the sidebar, which clips its overflow.
  const [tip, setTip] = useState<{ label: string; top: number; left: number } | null>(null);
  const showTip = (e: React.MouseEvent<HTMLElement> | React.FocusEvent<HTMLElement>, label: string) => {
    if (!collapsed || !window.matchMedia("(min-width: 1024px)").matches) return;
    const item = e.currentTarget.getBoundingClientRect();
    const side = e.currentTarget.closest("aside")!.getBoundingClientRect();
    setTip({ label, top: item.top + item.height / 2, left: side.right + 8 });
  };
  const hideTip = () => setTip(null);
  const tipFor = (label: string) => ({
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => showTip(e, label),
    onMouseLeave: hideTip,
    onFocus: (e: React.FocusEvent<HTMLElement>) => showTip(e, label),
    onBlur: hideTip,
  });
  const toggleCollapsed = () => {
    setTip(null);
    setAnimate(true);
    collapsedStore.set(!collapsed);
  };
  // Collapsed applies from the lg breakpoint up; the phone and tablet drawer always shows labels.
  const fade = `whitespace-nowrap transition-opacity duration-200 ${collapsed ? "lg:pointer-events-none lg:opacity-0" : ""}`;

  useEffect(() => {
    // Picks up a changed name or owner status; an ended session answers 401 and goes to Log in.
    api
      .me()
      .then((me) => {
        auth.setUser(me);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const load = () =>
      api
        .health()
        .then(setHealth)
        .catch(() => setHealth("offline"));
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

  const brand = (textClass = "") => (
    <div className="flex items-center gap-2.5">
      <div className="shrink-0 rounded-lg bg-gradient-to-br from-brand-500 to-violet-500 p-1.5 text-white shadow-lg shadow-brand-500/20">
        <BrainCircuit className="size-5" />
      </div>
      <div className={textClass}>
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
        {brand()}
        <span
          className={`ml-auto size-2 rounded-full ${ready ? "bg-emerald-400" : health === null ? "animate-pulse bg-slate-500" : "bg-amber-400"}`}
          title={statusText}
        />
      </div>
      <div
        className={`fixed inset-0 z-40 bg-slate-950/50 transition-opacity duration-300 lg:hidden ${
          open ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
        onClick={close}
        aria-hidden="true"
      />

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 shrink-0 flex-col overflow-x-hidden border-r border-slate-800 bg-slate-950 text-slate-300 transition-[translate,visibility] duration-300 ease-out lg:visible lg:static lg:z-auto lg:translate-x-0 ${
          open ? "visible translate-x-0" : "invisible -translate-x-full"
        } ${collapsed ? "lg:w-16" : "lg:w-64"} ${animate ? "lg:transition-[width] lg:duration-200" : "lg:transition-none"}`}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          hideTip();
          close();
        }}
      >
        <div className={`flex items-center justify-between gap-2 px-4 py-5 ${collapsed ? "lg:flex-col lg:gap-3" : ""}`}>
          {brand(`whitespace-nowrap ${collapsed ? "lg:hidden" : ""}`)}
          <button
            type="button"
            onClick={toggleCollapsed}
            {...tipFor("Expand sidebar")}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
            className="hidden shrink-0 rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none lg:flex"
          >
            {collapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
          </button>
          <button
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white lg:hidden"
            onClick={close}
            aria-label="Close menu"
          >
            <X className="size-5" />
          </button>
        </div>
        <nav className="flex-1 space-y-0.5 px-3 py-2">
          {NAV.filter((item) => !item.admin || isAdmin).map(({ href, label, icon: Icon }) => {
            const active = pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link
                key={href}
                href={href}
                onClick={() => {
                  hideTip();
                  close();
                }}
                {...tipFor(label)}
                aria-current={active ? "page" : undefined}
                className={`group relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-150 ${
                  active ? "bg-slate-800/80 text-white" : "hover:bg-slate-900 hover:text-white"
                }`}
              >
                {active && <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-brand-500" />}
                <Icon
                  className={`size-4 shrink-0 transition-colors ${active ? "text-brand-400" : "text-slate-500 group-hover:text-slate-300"}`}
                />
                <span className={fade}>{label}</span>
              </Link>
            );
          })}
        </nav>
        {/* Collapsed desktop: the model status shrinks to its dot and a short model name */}
        <StatusBox
          link={isAdmin}
          onClick={hideTip}
          {...tipFor(health && health !== "offline" ? `${statusText} · ${health.chat_model}` : statusText)}
          className={`mx-3 mb-1 hidden flex-col items-center gap-1.5 rounded-lg py-2.5 transition-colors ${isAdmin ? "hover:bg-slate-900" : ""} ${collapsed ? "lg:flex" : ""}`}
        >
          <span
            className={`size-2 rounded-full ${ready ? "bg-emerald-400" : health === null ? "animate-pulse bg-slate-500" : "bg-amber-400"}`}
          />
          {health && health !== "offline" && (
            <span className="line-clamp-2 w-full px-0.5 text-center text-[10px] leading-tight break-words text-slate-500">
              {shortModelName(health.chat_model)}
            </span>
          )}
          <span className="sr-only">{statusText}</span>
        </StatusBox>
        <StatusBox
          link={isAdmin}
          onClick={close}
          className={`m-3 rounded-lg border border-slate-800 px-3 py-2.5 text-xs whitespace-nowrap transition-colors ${
            isAdmin ? "hover:border-slate-700 hover:bg-slate-900" : ""
          } ${collapsed ? "lg:hidden" : ""}`}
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
        </StatusBox>
        {user && (
          <>
            <Link
              href="/profile"
              onClick={close}
              aria-current={pathname === "/profile" ? "page" : undefined}
              aria-label={collapsed ? `Profile: ${user.name}` : undefined}
              className={`mx-3 flex items-center gap-3 rounded-lg px-3 py-1.5 text-xs transition-colors hover:bg-slate-900 ${
                pathname === "/profile" ? "bg-slate-900" : ""
              }`}
              {...tipFor(user.name)}
            >
              <span
                aria-hidden="true"
                className="-ml-1 flex size-6 shrink-0 items-center justify-center rounded-full bg-slate-800 text-[11px] font-semibold text-slate-200"
              >
                {user.name.trim().charAt(0).toUpperCase() || "?"}
              </span>
              <div className={`min-w-0 ${fade}`}>
                <div className="truncate text-slate-200">{user.name}</div>
                <div className="truncate text-slate-500">{user.email}</div>
              </div>
            </Link>
            <button
              type="button"
              onClick={async () => {
                await api.logout().catch(() => {}); // ends the session on the server; sign out locally regardless
                auth.clear();
                // a full page load, so nothing from the signed-in session stays in memory
                // eslint-disable-next-line @next/next/no-location-assign-relative-destination
                window.location.assign("/login");
              }}
              {...tipFor("Sign out")}
              className="mx-3 mb-3 flex items-center gap-3 rounded-lg px-3 py-2 text-xs text-slate-400 transition-colors hover:bg-slate-900 hover:text-white"
            >
              <LogOut className="size-4 shrink-0" />
              <span className={fade}>Sign out</span>
            </button>
          </>
        )}
      </aside>
      {tip && (
        <div
          role="tooltip"
          className="pointer-events-none fixed z-50 -translate-y-1/2 animate-fade-in rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium whitespace-nowrap text-white shadow-xl shadow-slate-950/40"
          style={{ top: tip.top, left: tip.left }}
        >
          {tip.label}
        </div>
      )}
    </>
  );
}

/** The model status box: a link to Settings for the owner, plain for everyone else (Settings is owner-only). */
function StatusBox({
  link,
  className,
  onClick,
  children,
  ...hover
}: {
  link: boolean;
  className: string;
  onClick: () => void;
  children: ReactNode;
  onMouseEnter?: React.MouseEventHandler<HTMLElement>;
  onMouseLeave?: () => void;
  onFocus?: React.FocusEventHandler<HTMLElement>;
  onBlur?: () => void;
}) {
  return link ? (
    <Link href="/settings" onClick={onClick} className={className} {...hover}>
      {children}
    </Link>
  ) : (
    <div className={className} onMouseEnter={hover.onMouseEnter} onMouseLeave={hover.onMouseLeave}>
      {children}
    </div>
  );
}
