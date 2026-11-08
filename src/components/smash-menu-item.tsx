import { Hammer } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { setSmashing } from '#/lib/smash/store'

// The way in (VEN-1067). One way only: once the mode is on, the overlay
// covers this menu, so leaving is the overlay's own button or Escape — see
// smash-mode.tsx.
export function SmashMenuItem() {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="w-full justify-start"
      onClick={() => setSmashing(true)}
    >
      <Hammer className="size-4" aria-hidden />
      Smash mode
    </Button>
  )
}
