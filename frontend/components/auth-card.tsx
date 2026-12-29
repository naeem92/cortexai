import { Brain } from "lucide-react";
import type { FormEvent, ReactNode } from "react";
import { PasswordInput } from "@/components/ui";

/** The split layout shared by the Log in and Create account pages: the form, and a brand panel on wide screens. */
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
    <div className="grid min-h-full bg-neutral-50 lg:grid-cols-2">
      <div className="flex items-center justify-center px-5 py-10 sm:px-10">
        <form
          onSubmit={onSubmit}
          noValidate
          className="w-full max-w-md animate-fade-in space-y-5 [&_.btn-primary]:h-12 [&_.btn-primary]:rounded-xl [&_.input]:h-12 [&_.input]:rounded-xl [&_.input]:bg-white"
        >
          <div className="mb-8 flex items-center gap-4">
            <div className="grid size-12 shrink-0 place-items-center rounded-xl bg-neutral-900 text-white shadow-sm">
              <Brain className="size-6" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-[28px] leading-tight font-bold tracking-tight text-neutral-900">DocsBrain</h1>
              <p className="text-[15px] text-neutral-500">{subtitle}</p>
            </div>
          </div>
          {children}
        </form>
      </div>
      <aside className="hidden items-center justify-center bg-neutral-900 p-12 text-center lg:flex">
        <div className="max-w-md animate-fade-in">
          <Brain className="mx-auto size-14 text-white" strokeWidth={1.75} aria-hidden="true" />
          <p className="mt-8 text-4xl leading-tight font-bold tracking-tight text-balance text-white">
            Turn your documents into answers
          </p>
          <p className="mt-4 text-base text-neutral-300">Cited answers, summaries and insights from your own files, in seconds.</p>
        </div>
      </aside>
    </div>
  );
}

export function Field({ label, hint, ...input }: { label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium text-neutral-900">{label}</span>
      {input.type === "password" ? <PasswordInput {...input} /> : <input className="input w-full" {...input} />}
      {hint && <span className="block text-xs text-neutral-500">{hint}</span>}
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
