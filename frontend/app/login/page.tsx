"use client";

import { LogIn } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { AuthCard, Field, nextPath } from "@/components/auth-card";
import { Spinner } from "@/components/ui";
import { api, auth } from "@/lib/api";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setChecking(true);
    setError(null);
    try {
      auth.set(await api.login(email, password));
      window.location.assign(nextPath()); // a full load, so the server draws the signed-in sidebar
    } catch (err) {
      setError((err as Error).message);
      setChecking(false);
    }
  }

  return (
    <AuthCard subtitle="Sign in to your workspace" onSubmit={submit}>
      <Field
        label="Email"
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        autoComplete="email"
        autoFocus
        required
      />
      <Field
        label="Password"
        type="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoComplete="current-password"
        required
      />
      {error && (
        <p role="alert" className="animate-fade-in text-sm text-rose-600">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn-primary w-full justify-center" disabled={checking || !email || !password}>
        {checking ? <Spinner className="size-4 text-white/80" /> : <LogIn className="size-4" />}
        {checking ? "Signing in…" : "Sign in"}
      </button>
      <p className="text-center text-sm text-neutral-500">
        New to CortexAI?{" "}
        <Link href="/register" className="font-medium text-brand-600 hover:text-brand-700">
          Create an account
        </Link>
      </p>
    </AuthCard>
  );
}
