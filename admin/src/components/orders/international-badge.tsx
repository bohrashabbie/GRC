"use client"

import { Globe } from "lucide-react"
import { useLocale } from "next-intl"

import { Badge } from "@/components/ui/badge"
import type { OrderOut } from "@/lib/api/types"

/** The country an order is going to, shown only when it is not Kuwait. */
export function InternationalBadge({ order }: { order: OrderOut }) {
  const locale = useLocale()
  const country = order.addresses.find((a) => a.type === "shipping")?.country_code
  if (!country || country === "KW") return null

  return (
    <Badge variant="outline" className="whitespace-nowrap">
      <Globe aria-hidden />
      {new Intl.DisplayNames([locale], { type: "region" }).of(country) ?? country}
    </Badge>
  )
}
