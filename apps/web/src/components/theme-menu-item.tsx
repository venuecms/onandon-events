import { useId, useState } from 'react'
import { Palette } from 'lucide-react'
import { Button } from '#/components/ui/button'
import {
  defaultInk,
  isDark,
  paperContrast,
  readInk,
  setDark,
  setInk,
} from '#/lib/theme/theme'
import { cn } from '#/lib/utils'
import { useTranslate } from '#/lib/i18n/context'

const MIN_READABLE_CONTRAST = 4.5

// The Theme row of the account menu: dark mode, and the colour the site uses in
// place of black. Reads the current theme on open rather than on render, so the
// server-rendered header never depends on it.
export function ThemeMenuItem() {
  const t = useTranslate()
  const inputId = useId()
  const switchId = useId()
  const [open, setOpen] = useState(false)
  const [ink, setInkState] = useState<string | null>(null)
  const [dark, setDarkState] = useState(false)

  function chooseInk(color: string | null) {
    setInk(color)
    setInkState(color)
  }

  function chooseDark(next: boolean) {
    setDark(next)
    setDarkState(next)
  }

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="w-full justify-start"
        aria-expanded={open}
        onClick={() => {
          setInkState(readInk())
          setDarkState(isDark())
          setOpen((was) => !was)
        }}
      >
        <Palette className="size-4" aria-hidden />
        {t('theme.label')}
      </Button>
      {open ? (
        <div className="flex flex-col gap-2 px-2 py-1.5">
          <div className="flex h-8 items-center justify-between gap-2">
            <label htmlFor={switchId} className="text-sm">
              {t('theme.darkMode')}
            </label>
            <button
              id={switchId}
              type="button"
              role="switch"
              aria-checked={dark}
              onClick={() => chooseDark(!dark)}
              className={cn(
                'relative h-5 w-9 shrink-0 cursor-pointer rounded-full border border-input outline-none transition focus-visible:ring-[3px] focus-visible:ring-ring/50',
                dark ? 'bg-foreground' : 'bg-secondary',
              )}
            >
              <span
                aria-hidden
                className={cn(
                  'absolute top-0.5 left-0.5 size-3.5 rounded-full transition-transform',
                  dark ? 'translate-x-4 bg-background' : 'bg-foreground',
                )}
              />
            </button>
          </div>
          <div className="flex items-center gap-2">
            <input
              id={inputId}
              type="color"
              value={ink ?? defaultInk(dark)}
              onChange={(e) => chooseInk(e.target.value)}
              className="h-8 w-10 shrink-0 cursor-pointer rounded-md border border-input bg-transparent p-0.5"
            />
            <label htmlFor={inputId} className="min-w-0 flex-1 text-sm">
              {t('theme.foreground')}
            </label>
            <Button
              variant="ghost"
              size="sm"
              disabled={ink === null}
              onClick={() => chooseInk(null)}
            >
              {t('theme.reset')}
            </Button>
          </div>
          {ink && paperContrast(ink, dark) < MIN_READABLE_CONTRAST ? (
            <p className="text-xs text-muted-foreground">
              {t('theme.lowContrast')}
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  )
}
