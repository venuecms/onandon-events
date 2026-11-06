import { useId, useState } from 'react'
import { Palette } from 'lucide-react'
import { Button } from '#/components/ui/button'
import {
  DEFAULT_PAPER,
  inkContrast,
  readPaper,
  setPaper,
} from '#/lib/theme/paper'

const MIN_READABLE_CONTRAST = 4.5

// The Theme row of the account menu: picks the colour the site uses in place of
// white. Reads storage on open rather than on render, so the server-rendered
// header never depends on it.
export function ThemeMenuItem() {
  const inputId = useId()
  const [open, setOpen] = useState(false)
  const [paper, setPaperState] = useState<string | null>(null)

  function choose(color: string | null) {
    setPaper(color)
    setPaperState(color)
  }

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="w-full justify-start"
        aria-expanded={open}
        onClick={() => {
          setPaperState(readPaper())
          setOpen((was) => !was)
        }}
      >
        <Palette className="size-4" aria-hidden />
        Theme
      </Button>
      {open ? (
        <div className="px-2 py-1.5">
          <div className="flex items-center gap-2">
            <input
              id={inputId}
              type="color"
              value={paper ?? DEFAULT_PAPER}
              onChange={(e) => choose(e.target.value)}
              className="h-8 w-10 shrink-0 cursor-pointer rounded-md border border-input bg-transparent p-0.5"
            />
            <label htmlFor={inputId} className="min-w-0 flex-1 text-sm">
              Background
            </label>
            <Button
              variant="ghost"
              size="sm"
              disabled={paper === null}
              onClick={() => choose(null)}
            >
              Reset
            </Button>
          </div>
          {paper && inkContrast(paper) < MIN_READABLE_CONTRAST ? (
            <p className="mt-1.5 text-xs text-muted-foreground">
              Text is hard to read on a colour this dark.
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  )
}
