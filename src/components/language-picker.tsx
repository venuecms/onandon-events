import { useQueryClient } from '@tanstack/react-query'
import { LOCALE_NAMES, SUPPORTED_LOCALES } from '#/lib/i18n/locales'
import { setViewerLocale } from '#/lib/i18n/queries'
import { useLocale, useTranslate } from '#/lib/i18n/context'
import { cn } from '#/lib/utils'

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

  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      {/* A real label for the group, not a decorative one: the buttons below
          are five values of one setting, which is what `radiogroup` says and
          what lets a reader arrow between them. */}
      <span id="language-picker-label">{t('language.label')}</span>
      <div
        role="radiogroup"
        aria-labelledby="language-picker-label"
        className="flex flex-wrap items-baseline gap-x-3 gap-y-1"
      >
        {SUPPORTED_LOCALES.map((option) => {
          const selected = option === locale
          return (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={selected}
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
