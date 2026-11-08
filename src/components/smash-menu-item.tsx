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
export function SmashMenuItem() {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="w-full justify-start"
      onClick={() => askToSmash()}
    >
      <Hammer className="size-4" aria-hidden />
      Smash mode
    </Button>
  )
}
