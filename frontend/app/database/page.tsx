"use client";

import { ChevronLeft, ChevronRight, Database, Lock, RefreshCw, Table2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ErrorBanner, PageHeader, Spinner } from "@/components/ui";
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
    <div className="mx-auto max-w-7xl px-8 py-10">
      <PageHeader
        title="Database"
        description="Read-only view of the local SQLite database (backend/data/cortexai.db)."
        actions={
          <>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
              <Lock className="size-3" /> Read-only
            </span>
            <button className="btn btn-secondary" onClick={refresh}>
              <RefreshCw className="size-4" /> Refresh
            </button>
          </>
        }
      />
      {error && <ErrorBanner message={error} onClose={() => setError(null)} />}

      <div className="grid gap-6 lg:grid-cols-[14rem_1fr]">
        <nav className="card h-fit p-2" aria-label="Tables">
          {!tables && !error && <Spinner className="m-3 size-5" />}
          {tables?.map((t) => (
            <button
              key={t.name}
              onClick={() => selectTable(t.name)}
              className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm ${
                t.name === selected ? "bg-brand-50 font-medium text-brand-700" : "text-slate-700 hover:bg-slate-50"
              }`}
            >
              <Table2 className="size-4 shrink-0 opacity-60" />
              <span className="flex-1 truncate font-mono text-[13px]">{t.name}</span>
              <span className="text-xs text-slate-400 tabular-nums">{t.row_count.toLocaleString()}</span>
            </button>
          ))}
        </nav>

        <section className="card min-w-0 overflow-hidden">
          {!page ? (
            <div className="flex justify-center py-20">
              {loading ? <Spinner /> : <Database className="size-6 text-slate-300" />}
            </div>
          ) : (
            <>
              <header className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-3">
                <div>
                  <h2 className="font-mono text-sm font-semibold text-slate-900">{page.name}</h2>
                  <p className="text-xs text-slate-500">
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
                <p className="px-5 py-12 text-center text-sm text-slate-500">This table is empty.</p>
              ) : (
                <div className={`max-h-[70vh] overflow-auto ${loading ? "opacity-60" : ""}`}>
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-slate-50 text-slate-500">
                      <tr>
                        {page.columns.map((c) => (
                          <th key={c} className="border-b border-slate-200 px-3 py-2 font-mono font-medium whitespace-nowrap">
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {page.rows.map((row, i) => (
                        <tr
                          key={i}
                          onClick={() => setRecord(row)}
                          onKeyDown={(e) => e.key === "Enter" && setRecord(row)}
                          tabIndex={0}
                          className="cursor-pointer hover:bg-brand-50/40 focus:bg-brand-50/60 focus:outline-none"
                        >
                          {page.columns.map((c) => (
                            <td
                              key={c}
                              className={`max-w-64 truncate px-3 py-2 font-mono ${
                                row[c] === null ? "text-slate-300 italic" : "text-slate-700"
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
    <div className="flex items-center gap-2 text-xs text-slate-500">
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
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={`Record from ${table}`}
      >
        <header className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="font-semibold text-slate-900">Record</h2>
            <p className="font-mono text-xs text-slate-500">{table}</p>
          </div>
          <button className="btn btn-ghost p-1.5" onClick={onClose} aria-label="Close">
            <X className="size-5" />
          </button>
        </header>
        <dl className="flex-1 divide-y divide-slate-100 overflow-y-auto">
          {columns.map((c) => (
            <div key={c} className="grid grid-cols-[10rem_1fr] gap-4 px-6 py-3">
              <dt className="font-mono text-xs font-medium text-slate-500">{c}</dt>
              <dd
                className={`font-mono text-xs break-words whitespace-pre-wrap ${
                  record[c] === null ? "text-slate-300 italic" : "text-slate-800"
                }`}
              >
                {show(record[c])}
              </dd>
            </div>
          ))}
        </dl>
      </aside>
    </div>
  );
}
