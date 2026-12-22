"use client";

import {
  BrainCircuit,
  ChevronDown,
  ChevronsUpDown,
  Database,
  LayoutDashboard,
  Library,
  LogOut,
  Menu,
  MessageCircle,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  SquarePen,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { api, auth, parseUser, USER_EVENT } from "@/lib/api";
import { useConversations } from "@/lib/conversations";
import type { SessionUser } from "@/lib/session";
import { SIDEBAR_COOKIE } from "@/lib/sidebar";

const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/knowledge", label: "Knowledge", icon: Library },
  { href: "/whatsapp", label: "WhatsApp", icon: MessageCircle }, // the owner's agent page, or your own agent
  // App-wide pages: only the workspace owner sees them (the backend refuses everyone else too).
  { href: "/users", label: "Users", icon: Users, admin: true },
  { href: "/database", label: "Database", icon: Database, admin: true },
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

const desktop = () => window.matchMedia("(min-width: 1024px)").matches;

type Hover = {
  onMouseEnter: (e: React.MouseEvent<HTMLElement>) => void;
  onMouseLeave: () => void;
  onFocus: (e: React.FocusEvent<HTMLElement>) => void;
  onBlur: () => void;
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
  const [open, setOpen] = useState(false); // navigation drawer on small screens
  // The server snapshot is the cookie the layout read, so hydration matches the server HTML.
  const collapsed = useSyncExternalStore(collapsedStore.subscribe, collapsedStore.get, () => initialCollapsed);
  // Animate the width only after a click, so a reload with the sidebar collapsed doesn't visibly shrink it.
  const [animate, setAnimate] = useState(false);
  // Name tooltip for icons while collapsed (desktop only; on touch screens a tap navigates).
  // Rendered outside the sidebar, which clips its overflow.
  const [tip, setTip] = useState<{ label: string; top: number; left: number } | null>(null);
  const showTip = (e: React.MouseEvent<HTMLElement> | React.FocusEvent<HTMLElement>, label: string) => {
    if (!collapsed || !desktop()) return;
    const item = e.currentTarget.getBoundingClientRect();
    const side = e.currentTarget.closest("aside")!.getBoundingClientRect();
    setTip({ label, top: item.top + item.height / 2, left: side.right + 8 });
  };
  const hideTip = () => setTip(null);
  const tipFor = (label: string): Hover => ({
    onMouseEnter: (e) => showTip(e, label),
    onMouseLeave: hideTip,
    onFocus: (e) => showTip(e, label),
    onBlur: hideTip,
  });
  const toggleCollapsed = () => {
    setTip(null);
    setAnimate(true);
    collapsedStore.set(!collapsed);
  };
  const close = () => {
    hideTip();
    setOpen(false);
  };
  // Collapsed applies from the lg breakpoint up; the phone and tablet drawer always shows labels.
  const fade = `truncate whitespace-nowrap transition-opacity duration-200 ${collapsed ? "lg:pointer-events-none lg:opacity-0" : ""}`;
  const item = (active: boolean) =>
    `group relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors duration-150 ${
      active ? "selected-dark" : "text-neutral-300 hover:bg-neutral-700/40 hover:text-white"
    }`;
  const iconClass = (active: boolean) =>
    `size-[18px] shrink-0 transition-colors ${active ? "text-white" : "text-neutral-400 group-hover:text-neutral-200"}`;

  useEffect(() => {
    // Picks up a changed name or owner status; an ended session answers 401 and goes to Log in.
    api
      .me()
      .then((me) => auth.setUser(me))
      .catch(() => {});
  }, []);

  const brand = (
    <div className="flex min-w-0 items-center gap-2.5">
      <div className="shrink-0 rounded-lg bg-white/10 p-1.5 text-white ring-1 ring-white/10">
        <BrainCircuit className="size-5" />
      </div>
      <span className="text-[15px] font-semibold tracking-tight text-white">CortexAI</span>
    </div>
  );

  return (
    <>
      {/* Phones and tablets: a top bar; the navigation slides in from the left */}
      <div className="sidebar-neutral flex h-14 shrink-0 items-center gap-3 border-b border-neutral-700 bg-neutral-800 px-3 lg:hidden">
        <button
          className="rounded-lg p-2 text-neutral-300 transition hover:bg-neutral-700 hover:text-white"
          onClick={() => setOpen(true)}
          aria-label="Open menu"
          aria-expanded={open}
        >
          <Menu className="size-5" />
        </button>
        {brand}
      </div>
      <div
        className={`fixed inset-0 z-40 bg-neutral-900/50 transition-opacity duration-300 lg:hidden ${
          open ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
        onClick={close}
        aria-hidden="true"
      />

      <aside
        className={`sidebar-neutral fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] shrink-0 flex-col overflow-x-hidden border-r border-neutral-700/80 bg-neutral-800 text-neutral-300 transition-[translate,visibility] duration-300 ease-out lg:visible lg:static lg:z-auto lg:max-w-none lg:translate-x-0 ${
          open ? "visible translate-x-0" : "invisible -translate-x-full"
        } ${collapsed ? "lg:w-16" : "lg:w-64"} ${animate ? "lg:transition-[width] lg:duration-200" : "lg:transition-none"}`}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !(e.target as HTMLElement).closest("[role='menu']")) close();
        }}
      >
        <div className={`flex h-14 shrink-0 items-center justify-between gap-2 px-3 ${collapsed ? "lg:justify-center" : ""}`}>
          <Link href="/dashboard" onClick={close} className={`rounded-lg px-1 py-1 ${collapsed ? "lg:hidden" : ""}`}>
            {brand}
          </Link>
          <button
            type="button"
            onClick={toggleCollapsed}
            {...tipFor("Expand sidebar")}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
            className="hidden shrink-0 rounded-lg p-2 text-neutral-400 transition-colors hover:bg-neutral-700 hover:text-white focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:outline-none lg:flex"
          >
            {collapsed ? <PanelLeftOpen className="size-[18px]" /> : <PanelLeftClose className="size-[18px]" />}
          </button>
          <button
            className="rounded-lg p-2 text-neutral-400 transition hover:bg-neutral-700 hover:text-white lg:hidden"
            onClick={close}
            aria-label="Close menu"
          >
            <X className="size-5" />
          </button>
        </div>

        <nav aria-label="Main" className="space-y-0.5 px-2 pb-2">
          {user && (
            <Link href="/chat" onClick={close} {...tipFor("New chat")} className={item(false)}>
              <SquarePen className={iconClass(false)} />
              <span className={fade}>New chat</span>
            </Link>
          )}
          {NAV.filter((n) => !n.admin || isAdmin).map(({ href, label, icon: Icon }) => {
            const active = pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link
                key={href}
                href={href}
                onClick={close}
                {...tipFor(label)}
                aria-current={active ? "page" : undefined}
                className={item(active)}
              >
                <Icon className={iconClass(active)} />
                <span className={fade}>{label}</span>
              </Link>
            );
          })}
        </nav>

        {/* Takes the free height and scrolls; hidden (but still filling the space) when collapsed to icons */}
        <div
          className={`flex min-h-0 flex-1 flex-col transition-opacity duration-200 ${collapsed ? "lg:invisible lg:opacity-0" : ""}`}
        >
          {user && (
            <Suspense fallback={null}>
              <Recents onPick={close} />
            </Suspense>
          )}
        </div>

        {user && (
          <AccountMenu
            user={user}
            collapsed={collapsed}
            active={pathname === "/settings"}
            pathname={pathname}
            onNavigate={close}
            hover={tipFor("Account")}
            fade={fade}
          />
        )}
      </aside>
      {tip && (
        <div
          role="tooltip"
          className="pointer-events-none fixed z-50 -translate-y-1/2 animate-fade-in rounded-lg border border-neutral-600 bg-neutral-700 px-2.5 py-1.5 text-xs font-medium whitespace-nowrap text-white shadow-xl shadow-neutral-950/40"
          style={{ top: tip.top, left: tip.left }}
        >
          {tip.label}
        </div>
      )}
    </>
  );
}

/** The signed-in user's saved chats, newest first, titled by their first question. */
function Recents({ onPick }: { onPick: () => void }) {
  const conversations = useConversations();
  const pathname = usePathname();
  const chatId = useSearchParams().get("c");
  const activeId = pathname === "/chat" ? chatId : null;
  const [open, setOpen] = useState(true);
  return (
    <section aria-labelledby="recents-heading" className="flex min-h-0 flex-1 flex-col whitespace-nowrap">
      <h2 id="recents-heading" className="px-2 pt-3 pb-1">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls="recent-chats"
          className="flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-[11px] font-medium tracking-wider text-neutral-400 uppercase transition-colors hover:bg-neutral-700/50 hover:text-neutral-200"
        >
          Recent messages
          <ChevronDown className={`size-4 transition-transform duration-200 ${open ? "" : "-rotate-90"}`} aria-hidden />
        </button>
      </h2>
      <nav
        id="recent-chats"
        hidden={!open}
        aria-label="Recent chats"
        className="scrollbar-dark min-h-0 flex-1 space-y-px overflow-y-auto px-2 pb-2"
      >
        {conversations === null ? (
          <div role="status" aria-label="Loading chats" className="space-y-3 px-3 py-2">
            {[80, 65, 90, 55, 75].map((w) => (
              <div key={w} className="skeleton h-3.5 bg-neutral-700" style={{ width: `${w}%` }} />
            ))}
          </div>
        ) : conversations.length === 0 ? (
          <p className="px-3 py-1.5 text-xs whitespace-normal text-neutral-400">Your chats will appear here.</p>
        ) : (
          conversations.map((c) => (
            <Link
              key={c.id}
              href={`/chat?c=${c.id}`}
              onClick={onPick}
              title={c.title}
              aria-current={c.id === activeId ? "page" : undefined}
              className={`block truncate rounded-lg px-3 py-2 text-sm transition-colors duration-150 ${
                c.id === activeId ? "selected-dark" : "text-neutral-300 hover:bg-neutral-700/40 hover:text-white"
              }`}
            >
              {c.title}
            </Link>
          ))
        )}
      </nav>
    </section>
  );
}

/** The account button at the bottom of the sidebar, with its Settings / Sign out menu. */
function AccountMenu({
  user,
  collapsed,
  active,
  pathname,
  onNavigate,
  hover,
  fade,
}: {
  user: SessionUser;
  collapsed: boolean;
  active: boolean;
  pathname: string;
  onNavigate: () => void;
  hover: Hover;
  fade: string;
}) {
  // Rendered into <body> with fixed coordinates: inside the sidebar it would be clipped (the sidebar hides its
  // overflow and is only 64px wide collapsed), and focusing it would scroll the sidebar sideways.
  const [menu, setMenu] = useState<{ left: number; bottom: number; width: number } | null>(null);
  const [menuPath, setMenuPath] = useState(pathname);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const initial = user.name.trim().charAt(0).toUpperCase() || "?";
  const avatar = (
    <span
      aria-hidden="true"
      className="flex size-8 shrink-0 items-center justify-center rounded-full bg-neutral-600 text-xs font-semibold text-neutral-100"
    >
      {initial}
    </span>
  );

  if (menuPath !== pathname) {
    // navigated (e.g. Back): close the menu
    setMenuPath(pathname);
    setMenu(null);
  }

  const items = () => [...(menuRef.current?.querySelectorAll<HTMLElement>("[role='menuitem']") ?? [])];
  const hide = (focusButton = false) => {
    setMenu(null);
    if (focusButton) buttonRef.current?.focus();
  };
  const toggle = () => {
    if (menu) return hide();
    const r = buttonRef.current!.getBoundingClientRect();
    const beside = collapsed && desktop(); // a 64px sidebar: open to the right of the avatar
    setMenu(
      beside
        ? {
            left: buttonRef.current!.closest("aside")!.getBoundingClientRect().right + 8,
            bottom: window.innerHeight - r.bottom,
            width: 256,
          }
        : { left: r.left, bottom: window.innerHeight - r.top + 6, width: Math.max(r.width, 224) },
    );
  };

  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector<HTMLElement>("[role='menuitem']")?.focus();
    const outside = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menuRef.current?.contains(t) && !buttonRef.current?.contains(t)) setMenu(null);
    };
    const away = () => setMenu(null);
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", away);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", away);
    };
  }, [menu]);

  return (
    <div className="shrink-0 border-t border-neutral-700/80 p-2">
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        {...(menu ? {} : hover)}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        aria-controls={menu ? "account-menu" : undefined}
        aria-label={`Account: ${user.name}`}
        className={`group flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors duration-150 ${
          menu || active ? "selected-dark" : "hover:bg-neutral-700/40"
        }`}
      >
        {avatar}
        <span className={`min-w-0 flex-1 ${fade}`}>
          <span className="block truncate text-sm font-medium text-neutral-100">{user.name}</span>
          <span className="block truncate text-xs text-neutral-400">{user.is_admin ? "Owner" : user.email}</span>
        </span>
        <ChevronsUpDown className={`size-4 shrink-0 text-neutral-400 group-hover:text-neutral-300 ${collapsed ? "lg:hidden" : ""}`} />
      </button>

      {menu &&
        createPortal(
          <div
            ref={menuRef}
            id="account-menu"
            role="menu"
            aria-label="Account"
            style={{ left: menu.left, bottom: menu.bottom, width: menu.width }}
            className="sidebar-neutral fixed z-[60] animate-fade-in rounded-xl border border-neutral-700/80 bg-neutral-800 p-1.5 text-sm text-neutral-200 shadow-2xl shadow-black/50"
            onKeyDown={(e) => {
              const list = items();
              const at = list.indexOf(document.activeElement as HTMLElement);
              if (e.key === "Escape") {
                e.stopPropagation();
                hide(true);
              } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                list[(at + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length]?.focus();
              } else if (e.key === "Tab") {
                hide();
              }
            }}
          >
            <div className="flex items-center gap-3 px-2.5 py-2">
              {avatar}
              <div className="min-w-0">
                <div className="truncate font-medium text-white">{user.name}</div>
                <div className="truncate text-xs text-neutral-400">{user.email}</div>
              </div>
            </div>
            <div className="my-1 h-px bg-neutral-700" role="separator" />
            <Link
              href="/settings"
              role="menuitem"
              onClick={() => {
                hide();
                onNavigate();
              }}
              className="flex items-center gap-3 rounded-lg px-2.5 py-2 transition-colors outline-none hover:bg-neutral-700 focus-visible:bg-neutral-700"
            >
              <Settings className="size-4 text-neutral-400" /> Settings
            </Link>
            <div className="my-1 h-px bg-neutral-700" role="separator" />
            <button
              type="button"
              role="menuitem"
              onClick={async () => {
                await api.logout().catch(() => {}); // ends the session on the server; sign out locally regardless
                auth.clear();
                // a full page load, so nothing from the signed-in session stays in memory
                // eslint-disable-next-line @next/next/no-location-assign-relative-destination
                window.location.assign("/login");
              }}
              className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors outline-none hover:bg-neutral-700 focus-visible:bg-neutral-700"
            >
              <LogOut className="size-4 text-neutral-400" /> Sign out
            </button>
          </div>,
          document.body,
        )}
    </div>
  );
}
