
"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  ArrowRight,
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  LockKeyhole,
  Mail,
  ShieldCheck,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";

type AuthMode = "login" | "signup";

export default function LoginPage() {
  const [supabase] = useState(() => createClient());
  const [mode, setMode] = useState<AuthMode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  function changeMode(next: AuthMode) {
    if (busy) return;

    setMode(next);
    setError("");
    setSuccess("");
    setPassword("");
    setShowPassword(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (busy) return;

    setError("");
    setSuccess("");

    const cleanEmail = email.trim().toLowerCase();

    if (!cleanEmail || !password) {
      setError("Enter your email address and password.");
      return;
    }

    if (mode === "signup" && password.length < 8) {
      setError("Choose a password with at least 8 characters.");
      return;
    }

    setBusy(true);

    try {
      if (mode === "signup") {
        const { error: signupError, data } =
          await supabase.auth.signUp({
            email: cleanEmail,
            password,
            options: {
              emailRedirectTo: `${window.location.origin}/auth/confirm`,
            },
          });

        if (signupError) throw signupError;

        setPassword("");

        if (data.session) {
          // Fresh navigation ensures the Next.js Proxy
          // receives the newly issued Supabase cookies.
          window.location.replace("/");
          return;
        }

        setSuccess(
          "Check your email for the confirmation link. After confirming, return here to sign in."
        );
      } else {
        const { data, error: loginError } =
          await supabase.auth.signInWithPassword({
            email: cleanEmail,
            password,
          });

        if (loginError) throw loginError;

        if (!data.session) {
          throw new Error(
            "Sign-in did not return an active session. Please try again."
          );
        }

        // Preserve full browser navigation for session handling.
        window.location.replace("/");
        return;
      }
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Something went wrong. Please try again."
      );
    } finally {
      setBusy(false);
    }
  }

  const inputClass =
    "h-12 w-full rounded-xl border border-white/10 bg-white/[0.035] pl-11 text-base text-white outline-none transition-all duration-200 placeholder:text-neutral-600 hover:border-white/20 focus:border-white/40 focus:bg-white/[0.055] focus:ring-4 focus:ring-white/5 sm:text-sm";

  return (
    <main
      className="relative isolate flex min-h-dvh items-center justify-center overflow-hidden bg-[#09090b] pl-[max(1rem,var(--dt-safe-left))] pr-[max(1rem,var(--dt-safe-right))] pt-[calc(1.5rem_+_var(--dt-safe-top))] pb-[calc(1.5rem_+_var(--dt-safe-bottom))] font-sans text-neutral-100 sm:pt-[calc(2rem_+_var(--dt-safe-top))] sm:pb-[calc(2rem_+_var(--dt-safe-bottom))]"
      style={{ colorScheme: "dark" }}
    >
      {/* Background */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10"
        style={{
          background:
            "radial-gradient(ellipse at 50% 0%, rgba(255,255,255,0.075), transparent 55%)",
        }}
      />

      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 opacity-[0.035]"
        style={{
          backgroundImage:
            "linear-gradient(#ffffff 1px, transparent 1px), linear-gradient(90deg, #ffffff 1px, transparent 1px)",
          backgroundSize: "56px 56px",
          maskImage:
            "radial-gradient(ellipse at center, black, transparent 75%)",
        }}
      />

      <div className="relative w-full max-w-[440px]">

        {/* DashTracker branding */}
        <header className="mb-6 flex items-center justify-center gap-3 sm:mb-8">
          <Image
            src="/icons/icon-192.png"
            alt=""
            width={56}
            height={56}
            priority
            unoptimized
            className="h-14 w-14 shrink-0 rounded-2xl border border-white/10 object-cover shadow-lg shadow-black/30"
          />

          <div>
            <p className="text-xl font-bold tracking-tight">
              DashTracker
            </p>

            <p className="mt-0.5 text-[10px] font-medium tracking-[0.22em] text-neutral-500">
              PERSONAL LIFE OS
            </p>
          </div>
        </header>

        {/* Authentication card */}
        <section
          aria-label="DashTracker authentication"
          className="relative overflow-hidden rounded-[28px] border border-white/10 bg-gradient-to-b from-[#19191c] to-[#111113] p-6 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)] sm:p-8"
        >
          {/* Subtle top highlight */}
          <div
            aria-hidden="true"
            className="absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-white/30 to-transparent"
          />

          {/* Welcome heading */}
          <div className="mb-6">
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-neutral-200">
              <LockKeyhole size={20} aria-hidden="true" />
            </div>

            <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">
              {mode === "login"
                ? "Welcome back"
                : "Create your account"}
            </h1>

            <p className="mt-2 text-sm leading-6 text-neutral-400">
              {mode === "login"
                ? "Sign in to your personal workspace."
                : "Start organizing your day with DashTracker."}
            </p>
          </div>

          {/* Sign in / Sign up switch */}
          <div
            role="group"
            aria-label="Authentication mode"
            className="mb-6 grid grid-cols-2 rounded-xl border border-white/[0.07] bg-black/30 p-1"
          >
            {(["login", "signup"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={mode === option}
                disabled={busy}
                onClick={() => changeMode(option)}
                className={`h-10 rounded-lg text-sm font-medium transition-all duration-200 focus-visible:outline-2 focus-visible:outline-neutral-400 disabled:opacity-60 ${
                  mode === option
                    ? "bg-neutral-100 text-neutral-950 shadow-sm"
                    : "text-neutral-400 hover:bg-white/5 hover:text-white"
                }`}
              >
                {option === "login" ? "Sign in" : "Sign up"}
              </button>
            ))}
          </div>

          <form
            onSubmit={submit}
            aria-busy={busy}
            className="space-y-5"
          >
            {/* Email address */}
            <div>
              <label
                htmlFor="email"
                className="mb-2 block text-xs font-medium text-neutral-300"
              >
                Email address
              </label>

              <div className="relative">
                <Mail
                  size={17}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-500"
                />

                <input
                  id="email"
                  required
                  type="email"
                  name="email"
                  autoComplete="email"
                  maxLength={254}
                  value={email}
                  onChange={(event) =>
                    setEmail(event.target.value)
                  }
                  placeholder="you@example.com"
                  className={`${inputClass} pr-4`}
                />
              </div>
            </div>

            {/* Password */}
            <div>
              <label
                htmlFor="password"
                className="mb-2 block text-xs font-medium text-neutral-300"
              >
                Password
              </label>

              <div className="relative">
                <LockKeyhole
                  size={17}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-500"
                />

                <input
                  id="password"
                  required
                  type={showPassword ? "text" : "password"}
                  name="password"
                  minLength={
                    mode === "signup" ? 8 : undefined
                  }
                  autoComplete={
                    mode === "signup"
                      ? "new-password"
                      : "current-password"
                  }
                  value={password}
                  onChange={(event) =>
                    setPassword(event.target.value)
                  }
                  placeholder={
                    mode === "signup"
                      ? "At least 8 characters"
                      : "Enter your password"
                  }
                  className={`${inputClass} pr-12`}
                />

                {/* Correctly centred visibility button */}
                <button
                  type="button"
                  aria-label={
                    showPassword
                      ? "Hide password"
                      : "Show password"
                  }
                  title={
                    showPassword
                      ? "Hide password"
                      : "Show password"
                  }
                  onClick={() =>
                    setShowPassword((value) => !value)
                  }
                  className="absolute inset-y-0 right-1 flex w-11 items-center justify-center rounded-lg text-neutral-500 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-neutral-400"
                >
                  {showPassword ? (
                    <EyeOff size={18} aria-hidden="true" />
                  ) : (
                    <Eye size={18} aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {/* Error message */}
            {error && (
              <div
                role="alert"
                className="flex items-start gap-3 rounded-xl border border-red-500/20 bg-red-500/[0.07] px-3.5 py-3 text-sm leading-5 text-red-300"
              >
                <AlertCircle
                  size={18}
                  aria-hidden="true"
                  className="mt-0.5 shrink-0"
                />

                <p>{error}</p>
              </div>
            )}

            {/* Success message */}
            {success && (
              <div
                role="status"
                className="flex items-start gap-3 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.07] px-3.5 py-3 text-sm leading-5 text-emerald-300"
              >
                <CheckCircle2
                  size={18}
                  aria-hidden="true"
                  className="mt-0.5 shrink-0"
                />

                <p>{success}</p>
              </div>
            )}

            {/* Submit button */}
            <button
              type="submit"
              disabled={busy}
              className="group flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-neutral-100 px-4 text-sm font-semibold text-neutral-950 shadow-lg shadow-black/20 transition-all duration-200 hover:bg-white hover:shadow-white/10 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? (
                <>
                  <Loader2
                    size={18}
                    className="animate-spin"
                    aria-hidden="true"
                  />

                  <span>
                    {mode === "login"
                      ? "Signing in..."
                      : "Creating account..."}
                  </span>
                </>
              ) : (
                <>
                  <span>
                    {mode === "login"
                      ? "Sign in"
                      : "Create account"}
                  </span>

                  <ArrowRight
                    size={17}
                    aria-hidden="true"
                    className="transition-transform group-hover:translate-x-1"
                  />
                </>
              )}
            </button>
          </form>

          {/* Account switching */}
          <div className="mt-6 border-t border-white/[0.07] pt-5">
            <p className="text-center text-xs leading-5 text-neutral-500">
              {mode === "login"
                ? "New to DashTracker? "
                : "Already have an account? "}

              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  changeMode(
                    mode === "login" ? "signup" : "login"
                  )
                }
                className="font-semibold text-neutral-200 underline decoration-neutral-600 underline-offset-4 transition-colors hover:text-white disabled:opacity-60"
              >
                {mode === "login"
                  ? "Create an account"
                  : "Sign in instead"}
              </button>
            </p>
          </div>
        </section>

        {/* Footer */}
        <footer className="mt-5 flex flex-col items-center gap-3 text-center">
          <div className="flex items-center gap-2 text-[11px] text-neutral-500">
            <ShieldCheck
              size={14}
              aria-hidden="true"
              className="text-neutral-400"
            />

            Secure authentication powered by Supabase
          </div>

          <Link
            href="/"
            className="text-xs text-neutral-400 transition-colors hover:text-white"
          >
            Back to DashTracker
          </Link>
        </footer>
      </div>
    </main>
  );
}
