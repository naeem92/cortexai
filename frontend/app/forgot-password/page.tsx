"use client";

import { ArrowLeft, MailCheck, Send } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { AuthCard, Field } from "@/components/auth-card";
import { Spinner } from "@/components/ui";
import { api } from "@/lib/api";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const address = email.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) return setError("Please enter a valid email address.");
    setSending(true);
    setError(null);
    try {
      await api.forgotPassword(address);
      setSentTo(address);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  }

  const back = (
    <p className="pt-3 text-center text-sm text-neutral-500">
      <Link href="/login" className="inline-flex items-center gap-1.5 font-medium text-neutral-900 hover:underline">
        <ArrowLeft className="size-4" aria-hidden="true" /> Back to sign in
      </Link>
    </p>
  );

  if (sentTo)
    return (
      <AuthCard subtitle="Check your email" onSubmit={(e) => e.preventDefault()}>
        <div
          role="status"
          className="flex gap-3 rounded-xl bg-emerald-50 p-4 text-sm text-emerald-900 ring-1 ring-emerald-200 ring-inset"
        >
          <MailCheck className="mt-0.5 size-5 shrink-0 text-emerald-700" aria-hidden="true" />
          <p>
            If <strong className="font-semibold">{sentTo}</strong> has a DocsBrain account, we&apos;ve sent it a link to reset the
            password. The link works for 1 hour. Check your spam folder if it doesn&apos;t arrive in a few minutes.
          </p>
        </div>
        <button type="button" className="btn btn-secondary w-full justify-center" onClick={() => setSentTo(null)}>
          Use a different email
        </button>
        {back}
      </AuthCard>
    );

  return (
    <AuthCard subtitle="Reset your password" onSubmit={submit}>
      <p className="text-sm text-neutral-600">
        Enter the email you sign in with, and we&apos;ll send you a link to choose a new password.
      </p>
      <Field
        label="Email"
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        autoComplete="email"
        autoFocus
        required
      />
      {error && (
        <p role="alert" className="animate-fade-in text-sm text-rose-600">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn-primary w-full justify-center" disabled={sending || !email.trim()}>
        {sending ? <Spinner className="size-4 text-white/80" /> : <Send className="size-4" />}
        {sending ? "Sending link…" : "Send reset link"}
      </button>
      {back}
    </AuthCard>
  );
}
