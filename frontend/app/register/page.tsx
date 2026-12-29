"use client";

import { Info, UserPlus } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { AuthCard, Field, nextPath, passwordProblem } from "@/components/auth-card";
import { Spinner } from "@/components/ui";
import { api, auth } from "@/lib/api";

export default function RegisterPage() {
  const [form, setForm] = useState({ name: "", email: "", password: "", confirm: "" });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: e.target.value });

  function problem(): string | null {
    if (!form.name.trim()) return "Please enter your name.";
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())) return "Please enter a valid email address.";
    const weak = passwordProblem(form.password);
    if (weak) return weak;
    if (form.password !== form.confirm) return "The passwords don't match.";
    return null;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found = problem();
    setError(found);
    if (found) return;
    setSaving(true);
    try {
      auth.set(await api.register(form.name.trim(), form.email.trim(), form.password));
      window.location.assign(nextPath());
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  return (
    <AuthCard subtitle="Create your private workspace" onSubmit={submit}>
      <Field label="Name" value={form.name} onChange={set("name")} autoComplete="name" autoFocus required maxLength={120} />
      <Field label="Email" type="email" value={form.email} onChange={set("email")} autoComplete="email" required />
      <Field
        label="Password"
        type="password"
        value={form.password}
        onChange={set("password")}
        autoComplete="new-password"
        required
        hint="At least 8 characters, with a letter and a number."
      />
      <Field
        label="Confirm password"
        type="password"
        value={form.confirm}
        onChange={set("confirm")}
        autoComplete="new-password"
        required
      />
      {error && (
        <p role="alert" className="animate-fade-in text-sm text-rose-600">
          {error}
        </p>
      )}
      <p className="flex gap-2 rounded-xl bg-neutral-100 px-3 py-2.5 text-xs text-neutral-600">
        <Info className="mt-px size-3.5 shrink-0 text-neutral-400" aria-hidden="true" />
        The workspace owner can view your documents and chats.
      </p>
      <button type="submit" className="btn btn-primary w-full justify-center" disabled={saving}>
        {saving ? <Spinner className="size-4 text-white/80" /> : <UserPlus className="size-4" />}
        {saving ? "Creating account…" : "Create account"}
      </button>
      <p className="pt-3 text-center text-sm text-neutral-500">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-neutral-900 hover:underline">
          Sign in
        </Link>
      </p>
    </AuthCard>
  );
}
