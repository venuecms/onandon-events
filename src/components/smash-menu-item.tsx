import { Hammer } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { askToSmash } from '#/lib/smash/store'

// The way in (VEN-1067). One way only: once the mode is on, the overlay
// covers this menu, so leaving is the overlay's own button or Escape — see
// smash-mode.tsx.
//
// Opens the warning rather than the mode (VEN-1073): a menu row that looks
// like a preference should not be how someone discovers the page can play
// music. The dialog behind it is SmashWarning.
//
// onPicked is how the menu holding this row gets to close itself. The
// warning puts a scrim over the whole page, and a menu left open under it
// sits there dimmed — the row is answered, so the menu is done.
export function SmashMenuItem({ onPicked }: { onPicked?: () => void }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="w-full justify-start"
      onClick={() => {
        askToSmash()
        onPicked?.()
      }}
    >
      <Hammer className="size-4" aria-hidden />
      Smash mode
    </Button>
  )
}
