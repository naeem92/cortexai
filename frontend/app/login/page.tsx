"use client";

import { BrainCircuit, LockKeyhole } from "lucide-react";
import { Spinner } from "@/components/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api, auth } from "@/lib/api";

export default function LoginPage() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setChecking(true);
    setError(null);
    try {
      if (!(await api.checkPassword(password))) {
        setError("That password is not correct.");
        return;
      }
      auth.set(password);
      const next = new URLSearchParams(window.location.search).get("next");
      // only same-site paths, never a full URL from the query string
      router.replace(next?.startsWith("/") && !next.startsWith("//") ? next : "/dashboard");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="flex min-h-full items-center justify-center bg-gradient-to-b from-slate-50 to-brand-50/40 p-4 sm:p-6">
      <form onSubmit={submit} className="card w-full max-w-sm animate-fade-in space-y-5 p-6 shadow-xl shadow-slate-900/5 sm:p-8">
        <div className="flex items-center gap-2.5">
          <div className="rounded-lg bg-gradient-to-br from-brand-500 to-violet-500 p-1.5 text-white">
            <BrainCircuit className="size-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold text-slate-900">CortexAI</h1>
            <p className="text-xs text-slate-500">Enter the password to continue</p>
          </div>
        </div>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-slate-700">Password</span>
          <input
            type="password"
            className="input w-full"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            autoFocus
            required
          />
        </label>
        {error && (
          <p role="alert" className="animate-fade-in text-sm text-rose-600">
            {error}
          </p>
        )}
        <button type="submit" className="btn btn-primary w-full justify-center" disabled={checking || !password}>
          {checking ? <Spinner className="size-4 text-white/80" /> : <LockKeyhole className="size-4" />}
          {checking ? "Checking…" : "Sign in"}
        </button>
      </form>
    </div>
  );
}
