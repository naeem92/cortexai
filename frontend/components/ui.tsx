import { AlertTriangle, CheckCircle2, Clock, Loader2, XCircle } from "lucide-react";
import type { ReactNode } from "react";
import type { DocStatus } from "@/lib/api";

const STATUS: Record<DocStatus, { label: string; className: string; icon: ReactNode }> = {
  pending: { label: "Pending", className: "bg-slate-100 text-slate-600", icon: <Clock className="size-3.5" /> },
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
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${s.className}`}>
      {s.icon}
      {s.label}
    </span>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
        {description && <p className="mt-1 text-sm text-slate-500">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
      <div className="mb-3 rounded-full bg-brand-50 p-3 text-brand-600">{icon}</div>
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      {children && <div className="mt-1 max-w-sm text-sm text-slate-500">{children}</div>}
    </div>
  );
}

export function ErrorBanner({ message, onClose }: { message: string; onClose?: () => void }) {
  return (
    <div role="alert" className="mb-6 flex items-start gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <p className="flex-1">{message}</p>
      {onClose && (
        <button onClick={onClose} className="text-rose-600 hover:text-rose-800" aria-label="Dismiss">
          ×
        </button>
      )}
    </div>
  );
}

export function Spinner({ className = "size-5" }: { className?: string }) {
  return <Loader2 className={`animate-spin text-slate-400 ${className}`} aria-label="Loading" />;
}
