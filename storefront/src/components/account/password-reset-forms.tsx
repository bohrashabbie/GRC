"use client";

import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";

import { chooseNewPassword, sendPasswordReset } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { Link } from "@/i18n/navigation";
import type { LocaleCode } from "@/types/shop";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const linkClass = "text-gold-700 underline underline-offset-4";

function Shell({ intro, children }: { intro: string; children: ReactNode }) {
  const t = useTranslations("account");
  return (
    <div className="container-site flex min-h-[70vh] items-center justify-center py-16">
      <div className="w-full max-w-md">
        <h1 className="font-display text-h1 text-ink-900">{t("resetTitle")}</h1>
        <p className="mt-2 text-sm text-ink-500">{intro}</p>
        <div className="mt-8">{children}</div>
        <p className="mt-6 text-center text-sm">
          <Link href="/account/login" className={linkClass}>
            {t("backToSignIn")}
          </Link>
        </p>
      </div>
    </div>
  );
}

function Problem({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="border-s-2 border-brick-600 bg-sand-100 px-4 py-3 text-sm text-brick-600">
      {children}
    </div>
  );
}

/** Asks for the email. When email is not set up, points at WhatsApp instead of
 *  promising a message that will never come. */
export function ForgotPasswordForm({ whatsappHref }: { whatsappHref: string }) {
  const t = useTranslations("account");
  const tCheckout = useTranslations("checkout");
  const locale = useLocale() as LocaleCode;
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string>();
  const [state, setState] = useState<"idle" | "sent" | "unavailable" | "failed">("idle");
  const [isPending, startTransition] = useTransition();

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!EMAIL_PATTERN.test(email.trim())) {
      setError(tCheckout("invalidEmail"));
      return;
    }
    setError(undefined);
    startTransition(async () => {
      const result = await sendPasswordReset(email.trim(), locale);
      setState(result.ok ? "sent" : result.code === "email_unavailable" ? "unavailable" : "failed");
    });
  }

  if (state === "sent") {
    return <Shell intro={t("resetSent", { email: email.trim() })}>{null}</Shell>;
  }

  return (
    <Shell intro={t("forgotIntro")}>
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        {state === "unavailable" && (
          <Problem>
            {t("resetUnavailable")}{" "}
            {whatsappHref && (
              <a href={whatsappHref} target="_blank" rel="noreferrer noopener" className="underline underline-offset-4">
                WhatsApp
              </a>
            )}
          </Problem>
        )}
        {state === "failed" && <Problem>{t("resetFailed")}</Problem>}
        <TextField
          label={t("email")}
          type="email"
          value={email}
          onChange={(event) => setEmail(event.currentTarget.value)}
          error={error}
          autoComplete="email"
          dir="ltr"
        />
        <Button type="submit" size="lg" className="w-full" disabled={isPending}>
          {isPending ? t("submitting") : t("sendResetLink")}
        </Button>
      </form>
    </Shell>
  );
}

/** Where the emailed link lands. */
export function ResetPasswordForm({ token }: { token: string }) {
  const t = useTranslations("account");
  const locale = useLocale() as LocaleCode;
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<{ password?: string; confirm?: string }>({});
  const [state, setState] = useState<"idle" | "done" | "expired" | "failed">(token ? "idle" : "expired");
  const [isPending, startTransition] = useTransition();

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const next = {
      password: password.length < 8 ? t("passwordTooShort") : undefined,
      confirm: password !== confirm ? t("passwordMismatch") : undefined,
    };
    setErrors(next);
    if (next.password || next.confirm) return;
    startTransition(async () => {
      const result = await chooseNewPassword(token, password, locale);
      setState(result.ok ? "done" : result.code === "reset_link_invalid" ? "expired" : "failed");
    });
  }

  if (state === "done") return <Shell intro={t("resetDone")}>{null}</Shell>;
  if (state === "expired") {
    return (
      <Shell intro={t("resetExpired")}>
        <Link href="/account/forgot-password" className={linkClass}>
          {t("sendResetLink")}
        </Link>
      </Shell>
    );
  }

  return (
    <Shell intro={t("resetIntro")}>
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        {state === "failed" && <Problem>{t("resetFailed")}</Problem>}
        <TextField
          label={t("newPassword")}
          type="password"
          value={password}
          onChange={(event) => setPassword(event.currentTarget.value)}
          error={errors.password}
          autoComplete="new-password"
        />
        <TextField
          label={t("confirmPassword")}
          type="password"
          value={confirm}
          onChange={(event) => setConfirm(event.currentTarget.value)}
          error={errors.confirm}
          autoComplete="new-password"
        />
        <Button type="submit" size="lg" className="w-full" disabled={isPending}>
          {isPending ? t("submitting") : t("saveChanges")}
        </Button>
      </form>
    </Shell>
  );
}
