import { BrainCircuit } from "lucide-react";
import type { FormEvent, ReactNode } from "react";
import { PasswordInput } from "@/components/ui";

/** The centred card shared by the Log in and Create account pages. */
export function AuthCard({
  subtitle,
  onSubmit,
  children,
}: {
  subtitle: string;
  onSubmit: (e: FormEvent) => void;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-full items-center justify-center bg-gradient-to-b from-slate-50 to-brand-50/40 p-4 sm:p-6">
      <form
        onSubmit={onSubmit}
        noValidate
        className="card w-full max-w-sm animate-fade-in space-y-5 p-6 shadow-xl shadow-slate-900/5 sm:p-8"
      >
        <div className="flex items-center gap-2.5">
          <div className="rounded-lg bg-gradient-to-br from-brand-500 to-violet-500 p-1.5 text-white">
            <BrainCircuit className="size-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold text-slate-900">CortexAI</h1>
            <p className="text-xs text-slate-500">{subtitle}</p>
          </div>
        </div>
        {children}
      </form>
    </div>
  );
}

export function Field({ label, hint, ...input }: { label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium text-slate-700">{label}</span>
      {input.type === "password" ? <PasswordInput {...input} /> : <input className="input w-full" {...input} />}
      {hint && <span className="block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

/** Where to go after signing in: only same-site paths from ?next=, never a full URL. */
export function nextPath() {
  const next = new URLSearchParams(window.location.search).get("next");
  return next?.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
}

export function passwordProblem(password: string): string | null {
  if (password.length < 8) return "Password must be at least 8 characters.";
  if (password.length > 200) return "Password must be at most 200 characters.";
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return "Password must contain a letter and a number.";
  return null;
}
