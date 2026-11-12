import { Hammer } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { useTranslate } from '#/lib/i18n/context'
import { startSmashing } from '#/lib/smash/store'

// The way in (VEN-1067). One way only: once the mode is on, the overlay
// covers this menu, so leaving is the overlay's own button or Escape — see
// smash-mode.tsx.
//
// Straight into the mode. For a while this opened a dialog about the volume
// first, because the mode played a synthesised punk band and a menu row that
// looks like a preference should not be how someone discovers that; the band
// is gone and the mode is silent (VEN-1073).
//
// onPicked is how the menu holding this row gets to close itself. The
// overlay covers the whole page, and a menu left open under it sits there
// until the next click somewhere else — the row is answered, so the menu is
// done.
export function SmashMenuItem({ onPicked }: { onPicked?: () => void }) {
  const t = useTranslate()
  return (
    <Button
      variant="ghost"
      size="sm"
      className="w-full justify-start"
      onClick={() => {
        startSmashing()
        onPicked?.()
      }}
    >
      <Hammer className="size-4" aria-hidden />
      {t('smash.mode')}
    </Button>
  )
}
