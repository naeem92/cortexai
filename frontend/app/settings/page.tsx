"use client";

import { Sparkles, UserRound } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useSyncExternalStore } from "react";
import { PageHeader } from "@/components/ui";
import { auth, parseUser, USER_EVENT } from "@/lib/api";
import { AccountSettings } from "./account";
import { AiSettings } from "./ai";

const subscribe = (fn: () => void) => {
  window.addEventListener(USER_EVENT, fn);
  return () => window.removeEventListener(USER_EVENT, fn);
};

export default function SettingsPage() {
  return (
    <Suspense>
      <Settings />
    </Suspense>
  );
}

function Settings() {
  const user = parseUser(useSyncExternalStore(subscribe, auth.userCookie, () => null));
  const requested = useSearchParams().get("tab");
  const tabs = [
    { id: "account", label: "Account", icon: UserRound },
    ...(user?.is_admin ? [{ id: "ai", label: "AI & retrieval", icon: Sparkles }] : []),
  ];
  const tab = tabs.find((t) => t.id === requested)?.id ?? "account";

  return (
    <div className="page">
      <PageHeader
        title="Settings"
        description={user?.is_admin ? "Your account, and how DocsBrain answers." : "Your account details and password."}
      />
      {tabs.length > 1 && (
        <nav aria-label="Settings sections" className="mb-6 flex gap-1 border-b border-neutral-200">
          {tabs.map(({ id, label, icon: Icon }) => (
            <Link
              key={id}
              href={`/settings?tab=${id}`}
              replace
              aria-current={tab === id ? "page" : undefined}
              className={`-mb-px flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${
                tab === id ? "rounded-t-lg border-neutral-800 bg-neutral-100 text-neutral-900" : "rounded-t-lg border-transparent text-neutral-500 hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-800"
              }`}
            >
              <Icon className="size-4" />
              {label}
            </Link>
          ))}
        </nav>
      )}
      {tab === "ai" ? <AiSettings /> : <AccountSettings />}
    </div>
  );
}
