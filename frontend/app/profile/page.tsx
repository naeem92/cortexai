"use client";

import { Check } from "lucide-react";
import { type FormEvent, useState, useSyncExternalStore } from "react";
import { passwordProblem } from "@/components/auth-card";
import { ErrorBanner, Field, PageHeader, PasswordInput, Section, Spinner } from "@/components/ui";
import { api, auth, parseUser, USER_EVENT } from "@/lib/api";

const subscribe = (fn: () => void) => {
  window.addEventListener(USER_EVENT, fn);
  return () => window.removeEventListener(USER_EVENT, fn);
};

export default function ProfilePage() {
  const user = parseUser(useSyncExternalStore(subscribe, auth.userCookie, () => null));
  if (!user) return null; // the proxy only lets signed-in visitors reach this page
  return <ProfileForms name={user.name} email={user.email} isAdmin={user.is_admin} />;
}

function ProfileForms({ name: savedName, email: savedEmail, isAdmin }: { name: string; email: string; isAdmin: boolean }) {
  const [name, setName] = useState(savedName);
  const [email, setEmail] = useState(savedEmail);
  const [emailPassword, setEmailPassword] = useState("");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState<"profile" | "password" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const emailChanged = email.trim().toLowerCase() !== savedEmail;
  const profileChanged = name.trim() !== savedName || emailChanged;

  async function run(kind: "profile" | "password", action: () => Promise<string>) {
    setBusy(kind);
    setError(null);
    setNotice(null);
    try {
      setNotice(await action());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function saveProfile(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Please enter your name.");
    if (emailChanged && !emailPassword) return setError("Enter your current password to change your email.");
    run("profile", async () => {
      const saved = await api.updateMe(name.trim(), email.trim(), emailChanged ? emailPassword : "");
      auth.setUser(saved);
      setName(saved.name); // the server's tidied values (trimmed, lower-case email)
      setEmail(saved.email);
      setEmailPassword("");
      return "Profile saved.";
    });
  }

  function savePassword(e: FormEvent) {
    e.preventDefault();
    const problem = passwordProblem(next);
    if (problem) return setError(problem);
    if (next !== confirm) return setError("The new passwords don't match.");
    run("password", async () => {
      await api.changePassword(current, next);
      setCurrent("");
      setNext("");
      setConfirm("");
      return "Password changed. You've been signed out on your other devices.";
    });
  }

  return (
    <div className="page max-w-3xl">
      <PageHeader title="Profile" description="Your account details and password." />
      {error && <ErrorBanner message={error} onClose={() => setError(null)} />}
      {notice && (
        <div
          role="status"
          className="mb-6 flex animate-fade-in items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
        >
          <Check className="size-4" />
          {notice}
        </div>
      )}

      <div className="card mb-6 flex items-center gap-4 p-4 sm:p-6">
        <span
          aria-hidden="true"
          className="flex size-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-violet-500 text-lg font-semibold text-white"
        >
          {savedName.trim().charAt(0).toUpperCase() || "?"}
        </span>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-base font-semibold text-slate-900">{savedName}</h2>
            {isAdmin && <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">Owner</span>}
          </div>
          <p className="truncate text-sm text-slate-500">{savedEmail}</p>
        </div>
      </div>

      <form onSubmit={saveProfile} noValidate className="card mb-6">
        <Section title="Account details" hint="Your email is what you sign in with.">
          <Field label="Name">
            <input
              className="input w-full"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
              autoComplete="name"
            />
          </Field>
          <Field label="Email">
            <input
              className="input w-full"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              maxLength={255}
              autoComplete="email"
            />
          </Field>
          {emailChanged && (
            <Field label="Current password" help="Needed to change the email you sign in with.">
              <PasswordInput
                className="animate-fade-in"
                value={emailPassword}
                onChange={(e) => setEmailPassword(e.target.value)}
                autoComplete="current-password"
              />
            </Field>
          )}
          <div className="flex justify-end">
            <button type="submit" className="btn btn-primary" disabled={!profileChanged || busy !== null}>
              {busy === "profile" && <Spinner className="size-4 text-white/80" />}
              Save changes
            </button>
          </div>
        </Section>
      </form>

      <form onSubmit={savePassword} noValidate className="card">
        <Section
          title="Change password"
          hint="At least 8 characters, with a letter and a number. Your other devices will be signed out."
        >
          <Field label="Current password">
            <PasswordInput value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
          </Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="New password">
              <PasswordInput value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
            </Field>
            <Field label="Confirm new password">
              <PasswordInput value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
            </Field>
          </div>
          <div className="flex justify-end">
            <button type="submit" className="btn btn-primary" disabled={!current || !next || !confirm || busy !== null}>
              {busy === "password" && <Spinner className="size-4 text-white/80" />}
              Change password
            </button>
          </div>
        </Section>
      </form>
    </div>
  );
}
