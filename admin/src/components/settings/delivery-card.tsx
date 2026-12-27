"use client"

import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useTranslations } from "next-intl"
import { useState } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { usePermission } from "@/hooks/use-permission"
import { settingsApi } from "@/lib/api/endpoints"
import { getErrorMessage } from "@/lib/api/error-message"
import { PERMISSIONS } from "@/lib/permissions"
import { queryKeys } from "@/lib/query/keys"

/**
 * Everything the shop says and charges about delivery, in one form: the price
 * and wording of each delivery option, the free-delivery amount, and the
 * "Shipping & returns" text on product pages. Each box is one setting.
 */

const METHODS = ["standard", "express", "pickup", "international"] as const
const MONEY = /^\d+(\.\d{1,3})?$/
const FREE_FROM = "shipping.free_threshold"

const rateKey = (method: string) => `shipping.rate.${method}`
const textKey = (name: string, locale: string) => `shipping.text.${name}_${locale}`
const isMoney = (key: string) => key === FREE_FROM || key.startsWith("shipping.rate.")

export function DeliveryCard() {
  const t = useTranslations("settings.delivery")
  const c = useTranslations("common")
  const queryClient = useQueryClient()
  const canUpdate = usePermission(PERMISSIONS.settingsUpdate)

  // Only what was changed; everything else shows the saved value.
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [isSaving, setIsSaving] = useState(false)

  const settingsQuery = useQuery({
    queryKey: queryKeys.settings.list(null),
    queryFn: ({ signal }) => settingsApi.list(null, signal),
  })
  const saved = new Map(
    (settingsQuery.data ?? []).map((row) => [row.key, String(row.value ?? "")])
  )
  const valueOf = (key: string) => edits[key] ?? saved.get(key) ?? ""
  const changed = Object.keys(edits).filter(
    (key) => edits[key].trim() !== (saved.get(key) ?? "")
  )
  const isInvalid = (key: string) =>
    key in edits && isMoney(key) && !MONEY.test(edits[key].trim())

  async function save() {
    setIsSaving(true)
    try {
      for (const key of changed) {
        await settingsApi.update(key, {
          value: edits[key].trim(),
          group: "shipping",
          is_public: true,
        })
      }
      await queryClient.invalidateQueries({ queryKey: queryKeys.settings.all })
      setEdits({})
      toast.success(t("saved"))
    } catch (error) {
      toast.error(getErrorMessage(error, c("unknownError")))
    } finally {
      setIsSaving(false)
    }
  }

  function field(key: string, label: string, options: { rtl?: boolean; long?: boolean } = {}) {
    const props = {
      id: key,
      value: valueOf(key),
      disabled: !canUpdate || !settingsQuery.data,
      dir: options.rtl ? "rtl" : "ltr",
      "aria-invalid": isInvalid(key),
      onChange: (event: { target: { value: string } }) =>
        setEdits((current) => ({ ...current, [key]: event.target.value })),
    }
    return (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={key}>{label}</Label>
        {options.long ? (
          <Textarea rows={4} {...props} />
        ) : (
          <Input inputMode={isMoney(key) ? "decimal" : undefined} {...props} />
        )}
        {isInvalid(key) && (
          <p className="text-xs text-destructive">{t("priceInvalid")}</p>
        )}
      </div>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <div className="max-w-xs">{field(FREE_FROM, t("freeFrom"))}</div>

        {METHODS.map((method) => (
          <section key={method} className="flex flex-col gap-3 border-t border-border pt-4">
            <div>
              <h3 className="text-sm font-medium">{t(`methods.${method}`)}</h3>
              {method === "international" && (
                <p className="text-xs text-muted-foreground">{t("internationalHint")}</p>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-[8rem_1fr_1fr]">
              {field(rateKey(method), t("price"))}
              {field(textKey(method, "en"), t("textEn"))}
              {field(textKey(method, "ar"), t("textAr"), { rtl: true })}
            </div>
          </section>
        ))}

        <section className="flex flex-col gap-3 border-t border-border pt-4">
          <h3 className="text-sm font-medium">{t("homeTitle")}</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            {field(textKey("home", "en"), t("textEn"))}
            {field(textKey("home", "ar"), t("textAr"), { rtl: true })}
          </div>
        </section>

        <section className="flex flex-col gap-3 border-t border-border pt-4">
          <div>
            <h3 className="text-sm font-medium">{t("returnsTitle")}</h3>
            <p className="text-xs text-muted-foreground">{t("returnsHint")}</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {field(textKey("returns", "en"), t("textEn"), { long: true })}
            {field(textKey("returns", "ar"), t("textAr"), { rtl: true, long: true })}
          </div>
        </section>

        {canUpdate && (
          <div className="flex justify-end">
            <Button
              onClick={save}
              disabled={isSaving || changed.length === 0 || changed.some(isInvalid)}
            >
              {isSaving ? c("saving") : c("save")}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
