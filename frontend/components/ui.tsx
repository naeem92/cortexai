"use client";

import { AlertTriangle, CheckCircle2, Clock, Eye, EyeOff, Loader2, Plus, UploadCloud, X, XCircle } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ACCEPT, api, type Doc, type DocStatus } from "@/lib/api";

const STATUS: Record<DocStatus, { label: string; className: string; icon: ReactNode }> = {
  pending: { label: "Pending", className: "bg-neutral-100 text-neutral-600", icon: <Clock className="size-3.5" /> },
  processing: {
    label: "Processing",
    className: "bg-amber-50 text-amber-700",
    icon: <Loader2 className="size-3.5 animate-spin" />,
  },
  indexed: { label: "Indexed", className: "bg-emerald-50 text-emerald-700", icon: <CheckCircle2 className="size-3.5" /> },
  failed: { label: "Failed", className: "bg-rose-50 text-rose-700", icon: <XCircle className="size-3.5" /> },
};

export function StatusBadge({ status }: { status: DocStatus }) {
  const s = STATUS[status];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-colors ${s.className}`}
    >
      {s.icon}
      {s.label}
    </span>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4 sm:mb-8">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight text-balance text-neutral-900 sm:text-2xl">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-pretty text-neutral-500">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex animate-fade-in flex-col items-center justify-center rounded-xl border border-dashed border-neutral-300 bg-white px-6 py-12 text-center sm:py-14">
      <div className="mb-3 rounded-full bg-brand-50 p-3 text-brand-600">{icon}</div>
      <h3 className="text-sm font-semibold text-neutral-900">{title}</h3>
      {children && <div className="mt-1 max-w-sm text-sm text-neutral-500">{children}</div>}
    </div>
  );
}

export function ErrorBanner({ message, onClose }: { message: string; onClose?: () => void }) {
  return (
    <div
      role="alert"
      className="mb-6 flex animate-fade-in items-start gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <p className="flex-1">{message}</p>
      {onClose && (
        <button
          onClick={onClose}
          className="rounded p-0.5 text-rose-500 transition hover:bg-rose-100 hover:text-rose-800"
          aria-label="Dismiss"
        >
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}

export type UploadResult = { file: File; doc?: Doc; error?: string };

/**
 * Uploads the chosen files to a knowledge base and reports each result.
 * `variant="link"` renders the compact "Add another file" style used inside lists.
 */
export function UploadFileButton({
  kbId,
  onUploaded,
  variant = "button",
}: {
  kbId: string;
  onUploaded: (results: UploadResult[]) => void;
  variant?: "button" | "link";
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function upload(files: File[]) {
    setBusy(true);
    const results = await Promise.all(
      files.map((file) =>
        api.upload(kbId, file).then(
          (doc): UploadResult => ({ file, doc }),
          (e): UploadResult => ({ file, error: (e as Error).message }),
        ),
      ),
    );
    setBusy(false);
    onUploaded(results);
  }

  return (
    <>
      {variant === "link" ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => input.current?.click()}
          className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 transition-colors hover:text-emerald-800 disabled:text-neutral-400"
        >
          {busy ? <Spinner className="size-3.5 text-emerald-700" /> : <Plus className="size-3.5" />}
          {busy ? "Uploading…" : "Add another file"}
        </button>
      ) : (
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? <Spinner className="size-4 text-brand-500" /> : <UploadCloud className="size-4" />}
          {busy ? "Uploading…" : "Upload File"}
        </button>
      )}
      <input
        ref={input}
        type="file"
        multiple
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => {
          // Copy before resetting: the FileList empties when the input is cleared.
          if (e.target.files?.length) upload(Array.from(e.target.files));
          e.target.value = "";
        }}
      />
    </>
  );
}

export function Spinner({ className = "size-5 text-neutral-400" }: { className?: string }) {
  return <Loader2 className={`shrink-0 animate-spin ${className}`} aria-hidden />;
}

/** A grey shimmering block. Size and shape come from className. */
export function Skeleton({ className = "h-4 w-full" }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden />;
}

/** Wraps skeletons so screen readers hear one "loading" message instead of empty boxes. */
export function Loading({ label = "Loading", className, children }: { label?: string; className?: string; children: ReactNode }) {
  return (
    <div role="status" aria-busy="true" className={className}>
      <span className="sr-only">{label}…</span>
      {children}
    </div>
  );
}

/** Thin indeterminate bar for work that is in progress. */
export function ProgressBar({ className = "" }: { className?: string }) {
  return <div className={`progress-bar ${className}`} role="progressbar" aria-label="Working" />;
}

export function TypingDots() {
  return (
    <span className="inline-flex items-center gap-1" aria-hidden>
      {[0, 150, 300].map((delay) => (
        <span key={delay} className="typing-dot" style={{ animationDelay: `${delay}ms` }} />
      ))}
    </span>
  );
}

/** A panel that slides in over the page. Closes on Esc, backdrop click or the close button. */
export function Drawer({
  open,
  onClose,
  side = "right",
  title,
  subtitle,
  widthClass = "max-w-2xl",
  children,
}: {
  open: boolean;
  onClose: () => void;
  side?: "left" | "right";
  title: ReactNode;
  subtitle?: ReactNode;
  widthClass?: string;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open, onClose]);

  if (!open) return null;
  // Portal: an animated ancestor (.page fades in with a transform) would otherwise trap position: fixed.
  return createPortal(
    <div
      className={`fixed inset-0 z-50 flex animate-fade-in bg-neutral-900/40 backdrop-blur-[2px] ${side === "right" ? "justify-end" : "justify-start"}`}
      onClick={onClose}
    >
      <aside
        className={`flex h-full w-full ${widthClass} flex-col bg-white shadow-2xl ${
          side === "right" ? "animate-slide-in-right" : "animate-slide-in-left"
        }`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : undefined}
      >
        <header className="flex items-center justify-between gap-3 border-b border-neutral-200 px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 className="truncate font-semibold text-neutral-900">{title}</h2>
            {subtitle && <div className="truncate text-xs text-neutral-500">{subtitle}</div>}
          </div>
          <button className="btn btn-ghost p-1.5" onClick={onClose} aria-label="Close" autoFocus>
            <X className="size-5" />
          </button>
        </header>
        {children}
      </aside>
    </div>,
    document.body,
  );
}

type ConfirmOptions = {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  /** Red, destructive styling (default). Use false for actions that only take time, like re-indexing. */
  danger?: boolean;
};

/**
 * In-app replacement for window.confirm(). Render `dialog` once in the page, then
 * `if (!(await ask({...}))) return;` wherever a confirmation is needed.
 */
export function useConfirm(): [ReactNode, (options: ConfirmOptions) => Promise<boolean>] {
  const [pending, setPending] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const ask = useCallback(
    (options: ConfirmOptions) => new Promise<boolean>((resolve) => setPending({ ...options, resolve })),
    [],
  );
  const close = (ok: boolean) => {
    pending?.resolve(ok);
    setPending(null);
  };
  return [pending ? <ConfirmDialog {...pending} onClose={close} /> : null, ask];
}

function ConfirmDialog({
  title,
  message,
  confirmLabel = "Delete",
  danger = true,
  onClose,
}: ConfirmOptions & { onClose: (ok: boolean) => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex animate-fade-in items-center justify-center bg-neutral-900/40 p-4 backdrop-blur-[2px]"
      onClick={() => onClose(false)}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-message"
        className="w-full max-w-md animate-fade-in rounded-2xl bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex gap-4">
          <div
            className={`flex size-10 shrink-0 items-center justify-center rounded-full ${
              danger ? "bg-rose-50 text-rose-600" : "bg-amber-50 text-amber-600"
            }`}
          >
            <AlertTriangle className="size-5" />
          </div>
          <div className="min-w-0">
            <h2 id="confirm-title" className="font-semibold text-neutral-900">
              {title}
            </h2>
            <div id="confirm-message" className="mt-1.5 space-y-2 text-sm text-pretty text-neutral-600">
              {message}
            </div>
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          {/* Cancel gets focus, so Enter never deletes by accident. */}
          <button type="button" className="btn btn-secondary" onClick={() => onClose(false)} autoFocus>
            Cancel
          </button>
          <button
            type="button"
            className={`btn ${danger ? "bg-rose-600 text-white shadow-sm hover:bg-rose-700" : "btn-primary"}`}
            onClick={() => onClose(true)}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** A titled group of form fields inside a `card divide-y` form. */
/** A password field with an eye button that shows or hides what was typed. */
export function PasswordInput({ className = "", ...input }: Omit<React.InputHTMLAttributes<HTMLInputElement>, "type">) {
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <input {...input} type={shown ? "text" : "password"} className={`input w-full pr-10 ${className}`} />
      <button
        type="button"
        onClick={() => setShown(!shown)}
        aria-label={shown ? "Hide password" : "Show password"}
        aria-pressed={shown}
        title={shown ? "Hide password" : "Show password"}
        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-lg text-neutral-400 transition-colors hover:text-neutral-700 focus-visible:text-brand-600 focus-visible:outline-none"
      >
        {shown ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}

export function Section({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="px-4 py-5 sm:px-6">
      <h2 className="text-sm font-semibold text-neutral-900">{title}</h2>
      {hint && <p className="mb-4 text-xs text-neutral-500">{hint}</p>}
      <div className={hint ? "space-y-5" : "mt-4 space-y-5"}>{children}</div>
    </section>
  );
}

export function Field({ label, help, children }: { label: ReactNode; help?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-neutral-700">{label}</span>
      <div className="mt-1.5">{children}</div>
      {help && <span className="mt-1 block text-xs text-neutral-500">{help}</span>}
    </label>
  );
}
