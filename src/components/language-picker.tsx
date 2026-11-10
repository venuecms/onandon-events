import { useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { LOCALE_NAMES, SUPPORTED_LOCALES } from '#/lib/i18n/locales'
import { setViewerLocale } from '#/lib/i18n/queries'
import { useLocale, useTranslate } from '#/lib/i18n/context'
import { cn } from '#/lib/utils'
import type { KeyboardEvent } from 'react'

// The language switcher, in the footer (VEN-1096).
//
// In the footer and not in the account menu, where the theme picker lives, for
// one reason: that menu only exists for a signed-in viewer. A viewer who
// arrives in the wrong language — because that is what their browser asked for
// — is exactly the person who cannot read the page, and sending them to sign
// in first to get out of it is no answer. The footer renders for everyone, on
// every route.
//
// Laid out flat rather than behind a disclosure, so the way out is *visible*
// rather than something to be found: a viewer who cannot read the UI cannot
// read the label on a collapsed control either.
//
// Picking re-renders the page in place — no reload and no navigation — because
// every string reads the locale from context and no loader data carries copy.
// See `setViewerLocale` for the cookie that makes it outlast this document.
export function LanguagePicker() {
  const t = useTranslate()
  const locale = useLocale()
  const queryClient = useQueryClient()
  // The radios, so an arrow key can move focus to the one it selects. A
  // radiogroup is a single tab stop and keyboard navigation inside it is the
  // group's own job, which means moving DOM focus by hand.
  const radiosRef = useRef<Array<HTMLButtonElement | null>>([])

  // Arrow/Home/End, per the ARIA radiogroup pattern: the arrows wrap, and in a
  // radiogroup they *select* as they move rather than only focusing.
  //
  // This is not optional polish — `role="radiogroup"` is a promise. Without it
  // a screen reader announces "radio, 1 of 5" and the arrow keys a reader then
  // presses scroll the page instead, which is worse than the plain buttons
  // this started as, because the announcement says the keys should work.
  // Selecting on arrow is safe here: picking re-renders in place and the
  // viewer can arrow straight back.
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
    // The arrows would otherwise scroll the page, which is the thing a reader
    // inside a radiogroup is not expecting them to do.
    event.preventDefault()
    radiosRef.current[next]?.focus()
    setViewerLocale(queryClient, SUPPORTED_LOCALES[next])
  }

  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      {/* A real label for the group, not a decorative one: the buttons below
          are five values of one setting, which is what `radiogroup` says and
          what the handler above makes true. */}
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
              // Roving tabindex: the group is one tab stop, and the stop is
              // the checked radio. Without this all five take their own, so
              // Tab walks the languages one at a time — and a group whose
              // every member is tabbable is the other half of the
              // radiogroup contract broken.
              tabIndex={selected ? 0 : -1}
              onKeyDown={(event) => onKeyDown(event, index)}
              // Each language named in itself, never translated into the
              // current one — a viewer stuck in a language they cannot read
              // has to be able to recognise their own in this list. `lang`
              // marks it so a screen reader pronounces it that way too.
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
