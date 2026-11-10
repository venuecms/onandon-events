import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { CheckIcon, LanguagesIcon } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { LOCALE_NAMES, SUPPORTED_LOCALES } from '#/lib/i18n/locales'
import { setViewerLocale } from '#/lib/i18n/queries'
import { useLocale, useTranslate } from '#/lib/i18n/context'
import { cn } from '#/lib/utils'

// The Language row of the account menu, built like the Theme row beside it: a
// disclosure button that expands in place rather than a nested popover, so the
// account menu stays one surface.
//
// Picking writes the cookie and the query entry in one go (setViewerLocale),
// which re-renders the whole page in the new language without a reload — every
// string on screen reads the locale through useTranslate, and no loader data
// carries copy. The row deliberately stays open afterwards: a viewer who has
// just switched to a language they may have picked by mistake needs the way
// back to still be in front of them.
export function LanguageMenuItem() {
  const t = useTranslate()
  const locale = useLocale()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="w-full justify-start"
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
      >
        <LanguagesIcon className="size-4" aria-hidden />
        {t('language.label')}
        {/* The current language, so the row says what it is set to without
            having to be opened. */}
        <span className="ml-auto text-xs text-muted-foreground">
          {LOCALE_NAMES[locale]}
        </span>
      </Button>
      {open ? (
        // A radio group rather than a list of buttons: these are five values of
        // one setting, and that is what lets a screen reader say "2 of 5" and
        // arrow between them.
        <div
          role="radiogroup"
          aria-label={t('language.label')}
          className="flex flex-col"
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
                // current one: a viewer who has landed in a language they
                // cannot read has to be able to find their own in this list.
                lang={option}
                onClick={() => setViewerLocale(queryClient, option)}
                className={cn(
                  'flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none transition hover:bg-secondary focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  selected && 'font-medium',
                )}
              >
                {/* The tick holds its space when absent, so the names stay in
                    one column instead of shifting as the pick moves. */}
                <CheckIcon
                  className={cn('size-4 shrink-0', !selected && 'invisible')}
                  aria-hidden
                />
                {LOCALE_NAMES[option]}
              </button>
            )
          })}
        </div>
      ) : null}
    </>
  )
}
