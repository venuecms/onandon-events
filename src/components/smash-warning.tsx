import { HammerIcon, VolumeOffIcon } from 'lucide-react'
import { Button } from '#/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '#/components/ui/dialog'

// The sentence in front of the band (VEN-1073).
//
// Smash mode starts playing the moment it opens, and it is reached from a
// menu row that gives no sign of that — which is a page that suddenly makes
// a noise, in an office or on a train. So it says so first, and offers both
// ways out: not at all, or with the sound left off.
//
// Presentational on purpose, like LocationConsentDialog: the phase this is
// shown in belongs to lib/smash/store, so this one can be rendered straight
// in a test and read for its copy.
export function SmashWarning({
  onStart,
  onCancel,
}: {
  onStart: (muted: boolean) => void
  onCancel: () => void
}) {
  return (
    // Escape, the overlay and a swipe back are all the same answer as Cancel,
    // so they all land on onCancel rather than leaving the mode half-open.
    <Dialog open onOpenChange={(next) => next || onCancel()}>
      <DialogContent>
        <DialogTitle>Smash mode plays music</DialogTitle>
        <DialogDescription>
          Smash mode turns this page into glass you can break, over a punk band
          playing loud. Check your volume — or break it in silence instead.
        </DialogDescription>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="outline" onClick={() => onStart(true)}>
            <VolumeOffIcon aria-hidden />
            No sound
          </Button>
          {/* The click on this is the user gesture the browser requires
              before an AudioContext will play anything, so it has to be what
              enters the mode rather than something that arms it for later. */}
          <Button onClick={() => onStart(false)}>
            <HammerIcon aria-hidden />
            Play and smash
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
