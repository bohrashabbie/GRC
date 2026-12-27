"use client"

import { useEffect, useRef, useState } from "react"

import { Input } from "@/components/ui/input"

/**
 * A search box whose value lives in the URL.
 *
 * What is typed is kept here and passed on after a short pause. Tying the box
 * straight to the URL lost letters: every keystroke started a navigation, and
 * the next one was typed over the old value before the first had landed.
 */
export function SearchInput({
  value,
  onChange,
  placeholder,
  className,
}: {
  value: string | null
  onChange: (next: string | null) => void
  placeholder: string
  className?: string
}) {
  const [text, setText] = useState(value ?? "")
  const sent = useRef(value ?? "")
  const latestOnChange = useRef(onChange)

  useEffect(() => {
    latestOnChange.current = onChange
  })

  // The URL changed from outside (back button, cleared filters).
  useEffect(() => {
    if ((value ?? "") !== sent.current) {
      sent.current = value ?? ""
      setText(value ?? "")
    }
  }, [value])

  useEffect(() => {
    if (text.trim() === sent.current) return
    const timer = setTimeout(() => {
      sent.current = text.trim()
      latestOnChange.current(text.trim() || null)
    }, 300)
    return () => clearTimeout(timer)
  }, [text])

  return (
    <Input
      type="search"
      value={text}
      onChange={(event) => setText(event.target.value)}
      placeholder={placeholder}
      aria-label={placeholder}
      className={className}
    />
  )
}
