import { useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { LOCALE_NAMES, SUPPORTED_LOCALES } from '#/lib/i18n/locales'
import { setViewerLocale } from '#/lib/i18n/queries'
import { useLocale, useTranslate } from '#/lib/i18n/context'
import { cn } from '#/lib/utils'
import type { KeyboardEvent } from 'react'

// In the footer, not the account menu, so a signed-out viewer can escape a
// language they can't read.
export function LanguagePicker() {
  const t = useTranslate()
  const locale = useLocale()
  const queryClient = useQueryClient()
  const radiosRef = useRef<Array<HTMLButtonElement | null>>([])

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
    event.preventDefault()
    radiosRef.current[next]?.focus()
    setViewerLocale(queryClient, SUPPORTED_LOCALES[next])
  }

  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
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
              tabIndex={selected ? 0 : -1}
              onKeyDown={(event) => onKeyDown(event, index)}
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
