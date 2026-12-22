"use client";

import { ChevronLeft, ChevronRight, Database, Lock, RefreshCw, Table2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Drawer, ErrorBanner, Loading, PageHeader, ProgressBar, Skeleton } from "@/components/ui";
import { api, type DbPage, type DbTable } from "@/lib/api";

const PAGE_SIZE = 50;

function show(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

export default function DatabasePage() {
  const [tables, setTables] = useState<DbTable[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState<DbPage | null>(null);
  const [offset, setOffset] = useState(0);
  const [pageKey, setPageKey] = useState("");  // which table/offset `page` holds
  const [record, setRecord] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadTables = useCallback(
    () =>
      api
        .dbTables()
        .then((t) => {
          setTables(t);
          setSelected((s) => s ?? t.find((x) => x.name === "documents")?.name ?? t[0]?.name ?? null);
        })
        .catch((e) => setError(e.message)),
    [],
  );

  useEffect(() => {
    loadTables();
  }, [loadTables]);

  const wanted = `${selected}:${offset}`;
  const loading = selected !== null && pageKey !== wanted;

  useEffect(() => {
    if (!selected) return;
    api
      .dbRows(selected, PAGE_SIZE, offset)
      .then((p) => {
        setPage(p);
        setPageKey(`${selected}:${offset}`);
      })
      .catch((e) => setError(e.message));
  }, [selected, offset]);

  function selectTable(name: string) {
    setSelected(name);
    setOffset(0);
    setPage(null);
  }

  function refresh() {
    loadTables();
    if (selected) api.dbRows(selected, PAGE_SIZE, offset).then(setPage).catch((e) => setError(e.message));
  }

  return (
    <div className="page max-w-7xl">
      <PageHeader
        title="Database"
        description="Read-only view of the app's database tables."
        actions={
          <>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-neutral-100 px-2.5 py-1 text-xs font-medium text-neutral-600">
              <Lock className="size-3" /> Read-only
            </span>
            <button className="btn btn-secondary" onClick={refresh} disabled={loading}>
              <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} /> Refresh
            </button>
          </>
        }
      />
      {error && <ErrorBanner message={error} onClose={() => setError(null)} />}

      <div className="grid gap-6 lg:grid-cols-[14rem_1fr]">
        <nav className="card h-fit p-2" aria-label="Tables">
          {!tables && !error && (
            <Loading label="Loading tables" className="space-y-1">
              {[0, 1, 2, 3, 4, 5, 6].map((i) => (
                <div key={i} className="flex items-center gap-2 px-3 py-2.5">
                  <Skeleton className="size-4" />
                  <Skeleton className="h-3.5 flex-1" />
                  <Skeleton className="h-3 w-5" />
                </div>
              ))}
            </Loading>
          )}
          {tables?.map((t) => (
            <button
              key={t.name}
              onClick={() => selectTable(t.name)}
              aria-current={t.name === selected ? "true" : undefined}
              className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                t.name === selected ? "bg-brand-50 font-medium text-brand-700" : "text-neutral-700 hover:bg-neutral-50"
              }`}
            >
              <Table2 className="size-4 shrink-0 opacity-60" />
              <span className="flex-1 truncate font-mono text-[13px]">{t.name}</span>
              <span className="text-xs text-neutral-400 tabular-nums">{t.row_count.toLocaleString()}</span>
            </button>
          ))}
        </nav>

        <section className="card relative min-w-0 overflow-hidden">
          {loading && page && <ProgressBar className="absolute inset-x-0 top-0 z-10" />}
          {!page ? (
            loading || (!tables && !error) ? (
              <RowsSkeleton />
            ) : (
              <div className="flex justify-center py-20">
                <Database className="size-6 text-neutral-300" />
              </div>
            )
          ) : (
            <>
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 px-4 py-3 sm:px-5">
                <div>
                  <h2 className="font-mono text-sm font-semibold text-neutral-900">{page.name}</h2>
                  <p className="text-xs text-neutral-500">
                    {page.columns.length} columns · {page.total.toLocaleString()} rows · click a row to see every field
                  </p>
                </div>
                <Pager
                  offset={offset}
                  shown={page.rows.length}
                  total={page.total}
                  onPrev={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                  onNext={() => setOffset(offset + PAGE_SIZE)}
                />
              </header>
              {page.rows.length === 0 ? (
                <p className="px-5 py-12 text-center text-sm text-neutral-500">This table is empty.</p>
              ) : (
                <div className={`max-h-[70vh] animate-fade-in overflow-auto transition-opacity ${loading ? "opacity-50" : ""}`}>
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-neutral-50 text-neutral-500">
                      <tr>
                        {page.columns.map((c) => (
                          <th key={c} className="border-b border-neutral-200 px-3 py-2 font-mono font-medium whitespace-nowrap">
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {page.rows.map((row, i) => (
                        <tr
                          key={i}
                          onClick={() => setRecord(row)}
                          onKeyDown={(e) => e.key === "Enter" && setRecord(row)}
                          tabIndex={0}
                          className="cursor-pointer transition-colors hover:bg-brand-50/40 focus:bg-brand-50/60 focus:outline-none"
                        >
                          {page.columns.map((c) => (
                            <td
                              key={c}
                              className={`max-w-64 truncate px-3 py-2 font-mono ${
                                row[c] === null ? "text-neutral-300 italic" : "text-neutral-700"
                              }`}
                            >
                              {show(row[c])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {record && page && <RecordDrawer table={page.name} columns={page.columns} record={record} onClose={() => setRecord(null)} />}
    </div>
  );
}

function Pager({
  offset,
  shown,
  total,
  onPrev,
  onNext,
}: {
  offset: number;
  shown: number;
  total: number;
  onPrev: () => void;
  onNext: () => void;
}) {
  return (
    <div className="flex items-center gap-2 text-xs text-neutral-500">
      <span className="tabular-nums">
        {total === 0 ? "0" : `${offset + 1}–${offset + shown}`} of {total.toLocaleString()}
      </span>
      <button className="btn btn-secondary p-1.5" onClick={onPrev} disabled={offset === 0} aria-label="Previous page">
        <ChevronLeft className="size-4" />
      </button>
      <button
        className="btn btn-secondary p-1.5"
        onClick={onNext}
        disabled={offset + shown >= total}
        aria-label="Next page"
      >
        <ChevronRight className="size-4" />
      </button>
    </div>
  );
}

function RecordDrawer({
  table,
  columns,
  record,
  onClose,
}: {
  table: string;
  columns: string[];
  record: Record<string, unknown>;
  onClose: () => void;
}) {
  return (
    <Drawer open onClose={onClose} title="Record" subtitle={<span className="font-mono">{table}</span>}>
      <dl className="flex-1 divide-y divide-neutral-100 overflow-y-auto">
        {columns.map((c) => (
          <div key={c} className="grid gap-1 px-5 py-3 sm:grid-cols-[10rem_1fr] sm:gap-4 sm:px-6">
            <dt className="font-mono text-xs font-medium text-neutral-500">{c}</dt>
            <dd
              className={`font-mono text-xs break-words whitespace-pre-wrap ${
                record[c] === null ? "text-neutral-300 italic" : "text-neutral-800"
              }`}
            >
              {show(record[c])}
            </dd>
          </div>
        ))}
      </dl>
    </Drawer>
  );
}

function RowsSkeleton() {
  return (
    <Loading label="Loading rows">
      <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-3.5">
        <div className="space-y-1.5">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-3 w-56" />
        </div>
        <Skeleton className="h-8 w-28 rounded-lg" />
      </div>
      <div className="space-y-0 divide-y divide-neutral-100">
        {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
          <div key={i} className="flex gap-4 px-3 py-2.5">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="h-3.5 flex-1" />
            <Skeleton className="hidden h-3.5 w-20 sm:block" />
          </div>
        ))}
      </div>
    </Loading>
  );
}
