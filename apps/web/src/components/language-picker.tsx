import { useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { LOCALE_NAMES, SUPPORTED_LOCALES } from '#/lib/i18n/locales'
import { setViewerLocale } from '#/lib/i18n/queries'
import { useLocale, useTranslate } from '#/lib/i18n/context'
import { cn } from '#/lib/utils'
import type { KeyboardEvent } from 'react'

// The language switcher. In the footer rather than the account menu, where the
// theme picker lives, because that menu only exists for a signed-in viewer —
// and someone stuck in a language they cannot read should not have to sign in
// to get out of it. Flat rather than behind a disclosure for the same reason:
// they cannot read the label on a collapsed control either.
//
// Picking re-renders in place, no reload — every string on the page reads the
// locale from context. Not the document's <title> and description, which are
// resolved per load in the root route's `head` and follow on the next
// navigation; a router invalidate to pull them forward would re-run every
// loader, and the arrows here select as they move. See `setViewerLocale` for
// the cookie that outlasts the document.
export function LanguagePicker() {
  const t = useTranslate()
  const locale = useLocale()
  const queryClient = useQueryClient()
  // A radiogroup is a single tab stop, so moving focus inside it is the
  // group's own job.
  const radiosRef = useRef<Array<HTMLButtonElement | null>>([])

  // Arrow/Home/End per the ARIA radiogroup pattern: the arrows wrap, and they
  // *select* as they move. `role="radiogroup"` is a promise — a screen reader
  // announces "radio, 1 of 5", so the keys have to work.
  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = SUPPORTED_LOCALES.length - 1
    const next =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? index === last
          ? 0
          : index + 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? index === 0
            ? last
            : index - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null
    if (next === null) return
    // The arrows would otherwise scroll the page.
    event.preventDefault()
    radiosRef.current[next]?.focus()
    setViewerLocale(queryClient, SUPPORTED_LOCALES[next])
  }

  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      {/* A real label, not a decorative one: the buttons are five values of
          one setting. */}
      <span id="language-picker-label">{t('language.label')}</span>
      <div
        role="radiogroup"
        aria-labelledby="language-picker-label"
        className="flex flex-wrap items-baseline gap-x-3 gap-y-1"
      >
        {SUPPORTED_LOCALES.map((option, index) => {
          const selected = option === locale
          return (
            <button
              key={option}
              ref={(node) => {
                radiosRef.current[index] = node
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              // Roving tabindex: one tab stop, at the checked radio.
              tabIndex={selected ? 0 : -1}
              onKeyDown={(event) => onKeyDown(event, index)}
              // Marks the name as being in its own language, so a screen
              // reader pronounces it that way.
              lang={option}
              onClick={() => setViewerLocale(queryClient, option)}
              className={cn(
                'rounded-sm underline-offset-4 outline-none transition hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50',
                selected && 'font-medium text-foreground underline',
              )}
            >
              {LOCALE_NAMES[option]}
            </button>
          )
        })}
      </div>
    </div>
  )
}
