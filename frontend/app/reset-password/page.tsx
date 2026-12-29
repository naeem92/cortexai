"use client";

import { ArrowLeft, CircleCheck, KeyRound } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";
import { AuthCard, Field, passwordProblem } from "@/components/auth-card";
import { Spinner } from "@/components/ui";
import { api } from "@/lib/api";

function ResetForm() {
  const token = useSearchParams().get("token") ?? "";
  const [form, setForm] = useState({ password: "", confirm: "" });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found = passwordProblem(form.password) ?? (form.password !== form.confirm ? "The passwords don't match." : null);
    setError(found);
    if (found) return;
    setSaving(true);
    try {
      await api.resetPassword(token, form.password);
      setDone(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const requestNew = (
    <Link href="/forgot-password" className="font-medium text-neutral-900 underline underline-offset-2">
      Request a new link
    </Link>
  );

  if (done)
    return (
      <AuthCard subtitle="Password updated" onSubmit={(e) => e.preventDefault()}>
        <div
          role="status"
          className="flex gap-3 rounded-xl bg-emerald-50 p-4 text-sm text-emerald-900 ring-1 ring-emerald-200 ring-inset"
        >
          <CircleCheck className="mt-0.5 size-5 shrink-0 text-emerald-700" aria-hidden="true" />
          <p>Your password has been changed, and you&apos;ve been signed out on all devices. Sign in with your new password.</p>
        </div>
        <Link href="/login" className="btn btn-primary w-full justify-center">
          Sign in
        </Link>
      </AuthCard>
    );

  if (!token)
    return (
      <AuthCard subtitle="Choose a new password" onSubmit={(e) => e.preventDefault()}>
        <p role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-800 ring-1 ring-rose-200 ring-inset">
          This page only works from the link in your reset email. Open the email and click the link again, or {requestNew}.
        </p>
      </AuthCard>
    );

  return (
    <AuthCard subtitle="Choose a new password" onSubmit={submit}>
      <Field
        label="New password"
        type="password"
        value={form.password}
        onChange={set("password")}
        autoComplete="new-password"
        autoFocus
        required
        hint="At least 8 characters, with a letter and a number."
      />
      <Field
        label="Confirm new password"
        type="password"
        value={form.confirm}
        onChange={set("confirm")}
        autoComplete="new-password"
        required
      />
      {error && (
        <p role="alert" className="animate-fade-in text-sm text-rose-600">
          {error} {/link/.test(error) && requestNew}
        </p>
      )}
      <button type="submit" className="btn btn-primary w-full justify-center" disabled={saving || !form.password}>
        {saving ? <Spinner className="size-4 text-white/80" /> : <KeyRound className="size-4" />}
        {saving ? "Saving…" : "Set new password"}
      </button>
      <p className="pt-3 text-center text-sm text-neutral-500">
        <Link href="/login" className="inline-flex items-center gap-1.5 font-medium text-neutral-900 hover:underline">
          <ArrowLeft className="size-4" aria-hidden="true" /> Back to sign in
        </Link>
      </p>
    </AuthCard>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetForm />
    </Suspense>
  );
}
