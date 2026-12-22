"use client";

import { ChevronRight, Users } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { EmptyState, ErrorBanner, Loading, PageHeader, Skeleton } from "@/components/ui";
import { api, timeAgo, type AccountRow } from "@/lib/api";
import { AgentStatus, Avatar, OwnerBadge } from "./parts";

export default function UsersPage() {
  const [users, setUsers] = useState<AccountRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.accounts
      .list()
      .then(setUsers)
      .catch((e) => setError(e.message));
  }, []);

  return (
    <div className="page max-w-5xl">
      <PageHeader title="Users" description="Everyone with an account. Open one to see their workspace, read-only." />
      {error && <ErrorBanner message={error} />}
      {!users && !error && (
        <Loading label="Loading users" className="card divide-y divide-neutral-100">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3 px-4 py-4 sm:px-5">
              <Skeleton className="size-9 rounded-full" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-3.5 w-40" />
                <Skeleton className="h-3 w-56" />
              </div>
            </div>
          ))}
        </Loading>
      )}
      {users?.length === 0 && <EmptyState icon={<Users className="size-5" />} title="No accounts yet" />}
      {users && users.length > 0 && (
        <div className="card animate-fade-in overflow-hidden">
          <div className="hidden grid-cols-[minmax(0,1fr)_7rem_7rem_8rem_6rem_5rem_1rem] gap-4 border-b border-neutral-100 bg-neutral-50/60 px-5 py-2.5 text-xs font-medium text-neutral-500 md:grid">
            <span>User</span>
            <span>Joined</span>
            <span>Last sign-in</span>
            <span>WhatsApp</span>
            <span className="text-right">Documents</span>
            <span className="text-right">Chats</span>
            <span />
          </div>
          <ul className="divide-y divide-neutral-100">
            {users.map((u) => (
              <li key={u.id}>
                <Link
                  href={`/users/${u.id}`}
                  className="group grid grid-cols-[minmax(0,1fr)_1rem] items-center gap-4 px-4 py-3.5 transition-colors hover:bg-neutral-50 focus-visible:bg-neutral-50 focus-visible:outline-none sm:px-5 md:grid-cols-[minmax(0,1fr)_7rem_7rem_8rem_6rem_5rem_1rem]"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar name={u.name} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium text-neutral-900">{u.name}</span>
                        {u.is_admin && <OwnerBadge />}
                      </div>
                      <div className="truncate text-xs text-neutral-500">{u.email}</div>
                      <div className="mt-0.5 text-xs text-neutral-500 md:hidden">
                        {u.documents} documents · {u.conversations} chats · WhatsApp{" "}
                        {u.whatsapp.status === "connected"
                          ? "connected"
                          : u.whatsapp.status === "error"
                            ? "error"
                            : "not connected"}
                      </div>
                    </div>
                  </div>
                  <span className="hidden text-sm text-neutral-600 md:block">{timeAgo(u.created_at)}</span>
                  <span className="hidden text-sm text-neutral-600 md:block">
                    {u.last_login_at ? timeAgo(u.last_login_at) : "—"}
                  </span>
                  <span className="hidden md:block">
                    <AgentStatus conn={u.whatsapp} />
                  </span>
                  <span className="hidden text-right text-sm text-neutral-900 tabular-nums md:block">{u.documents}</span>
                  <span className="hidden text-right text-sm text-neutral-900 tabular-nums md:block">{u.conversations}</span>
                  <ChevronRight className="size-4 text-neutral-300 transition-colors group-hover:text-neutral-500" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
