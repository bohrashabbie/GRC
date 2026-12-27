"use client"

import { useTranslations } from "next-intl"
import { useSearchParams } from "next/navigation"
import { Suspense, useState } from "react"

import { BrandLogo } from "@/components/layout/brand-logo"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Link } from "@/i18n/navigation"
import { API_BASE_URL } from "@/lib/api/client"

const MIN_LENGTH = 10

/** Where the link in a staff password-reset email lands. */
export default function ResetPasswordPage() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-muted/30 px-4">
      <div className="w-full max-w-sm rounded-xl border border-border bg-card p-6 shadow-sm">
        <Suspense>
          <ResetForm />
        </Suspense>
      </div>
    </div>
  )
}

function ResetForm() {
  const t = useTranslations("auth")
  const c = useTranslations("common")
  const v = useTranslations("validation")
  const token = useSearchParams().get("token") ?? ""

  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [isDone, setIsDone] = useState(false)
  const [isSaving, setIsSaving] = useState(false)

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (password.length < MIN_LENGTH) return setError(v("passwordMin", { min: MIN_LENGTH }))
    if (password !== confirm) return setError(t("passwordMismatch"))
    setError(null)
    setIsSaving(true)
    try {
      const response = await fetch(`${API_BASE_URL}/auth/password-reset/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, new_password: password }),
      })
      if (response.ok) setIsDone(true)
      else setError(response.status === 401 ? t("resetExpired") : c("unknownError"))
    } catch {
      setError(c("unknownError"))
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col items-center gap-2 text-center">
        <BrandLogo size="lg" />
        <h1 className="text-xl font-semibold text-foreground">{t("forgotTitle")}</h1>
      </div>

      {isDone ? (
        <p className="text-center text-sm">{t("resetDone")}</p>
      ) : (
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="new-password">{t("newPassword")}</Label>
            <Input
              id="new-password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="confirm-password">{t("confirmPassword")}</Label>
            <Input
              id="confirm-password"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
            />
          </div>
          {error && (
            <p
              role="alert"
              className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {error}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={isSaving}>
            {isSaving ? c("saving") : c("save")}
          </Button>
        </form>
      )}

      <Link
        href="/login"
        className="text-center text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        {t("backToLogin")}
      </Link>
    </div>
  )
}
