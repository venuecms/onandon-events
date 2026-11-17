import { useState } from 'react'
import { LoaderCircleIcon, MoreHorizontal, Trash2 } from 'lucide-react'
import { Button } from '#/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '#/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu'
import { useEventDelete } from '#/lib/events/use-delete-event'
import { useTranslate } from '#/lib/i18n/context'
import { cn } from '#/lib/utils'

// The card's own control, in its top corner, and the one place on a card where
// something other than the title takes a click. It carries its own chip of
// paper so it stays legible over both states of a cover: the desaturated print
// at rest and the colour photograph on hover (see COVER_PHOTO).
//
// `absolute` with no z-index, and rendered after the header block — the title
// link stretches over the whole card through an `::after`, and a positioned
// element later in the DOM paints above it. A z-index here would make this a
// stacking context over that pseudo-element, which EventCard rules out for
// everything else on the card.
const TRIGGER = cn(
  'absolute end-2 top-2 flex size-7 items-center justify-center rounded-full',
  'bg-background/85 text-foreground/70 ring-1 ring-border backdrop-blur',
  'transition hover:bg-background hover:text-foreground',
  'focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
)

/**
 * Delete an event you published (VEN-1145).
 *
 * Only ever mounted on a card whose author is the viewer — EventCard decides
 * that, because only the surface drawing the card knows who is looking. The
 * menu holds one row for the same reason the dialog that writes these records
 * holds no delete: this is the only thing a card can do to a record.
 *
 * The row asks before it writes. Taking a record off the network cannot be
 * undone, and the menu alone is two presses of the same key away from doing
 * it: Radix opens a keyboard-driven menu with its first row focused, so Enter
 * on the trigger and Enter again would be the whole interaction. The dialog
 * puts Cancel under that second press instead, and is also where there is
 * room to say the delete is running and room to say it failed — the card is a
 * photograph with a title on it.
 */
export function EventCardMenu({
  did,
  rkey,
  // The event's title, so the trigger's accessible name says which card this
  // is, and the dialog says which event it is about. A grid of cards is
  // otherwise a page of identically named buttons.
  name,
}: {
  did: string
  rkey: string
  name: string
}) {
  const t = useTranslate()
  const [confirming, setConfirming] = useState(false)
  // Nothing to report back: a confirmed delete is recorded on the document,
  // and the card reads it from there — this menu unmounts with the card it is
  // on, dialog included.
  const { pending, error, remove, forget } = useEventDelete(did, rkey)

  // Closing is the answer "no", so it has to leave nothing behind — the red
  // line from the last attempt included, which would otherwise be read out
  // again as a fresh alert the next time the dialog opens.
  //
  // It closes mid-write too, deliberately. The write is already on its way and
  // the card will answer it either way; holding the dialog until a slow PDS
  // replies would be a modal with no exit over a page the overlay has made
  // inert — Escape and the overlay click come through here as well.
  function change(next: boolean) {
    if (!next) forget()
    setConfirming(next)
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          type="button"
          aria-label={t('eventMenu.label', { name })}
          className={TRIGGER}
        >
          <MoreHorizontal className="size-4" aria-hidden />
        </DropdownMenuTrigger>
        {/* Never photographed into smash mode's glass: captureFilter drops any
            data-smash subtree, and Radix keeps the content mounted for its
            fade — see the account menu in site-header. */}
        <DropdownMenuContent align="end" data-smash="menu">
          <DropdownMenuItem
            onSelect={() => setConfirming(true)}
            className="text-destructive focus:text-destructive"
          >
            {/* On the icon itself, which is how DropdownMenuItem's own
                `[&_svg:not([class*='text-'])]` rule hands a colour over: a
                `[&_svg]` variant here loses to it on specificity and the
                glyph paints muted beside red text. */}
            <Trash2 aria-hidden className="text-destructive" />
            {t('eventMenu.delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={confirming} onOpenChange={change}>
        <DialogContent data-smash="menu">
          <DialogTitle>{t('eventMenu.confirmTitle')}</DialogTitle>
          {/* The title it is about, which is the whole of how an author tells
              one card's menu from another's after the menu has closed. */}
          <DialogDescription className="wrap-anywhere">
            {t('eventMenu.confirmBody', { name })}
          </DialogDescription>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          {/* Cancel first in the DOM, which is what Radix focuses when the
              dialog opens: the press that opened it must not also confirm it. */}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="ghost" onClick={() => change(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              aria-disabled={pending}
              onClick={() => void remove()}
            >
              {pending ? (
                <LoaderCircleIcon className="animate-spin" aria-hidden />
              ) : null}
              {pending ? t('eventMenu.deleting') : t('eventMenu.confirm')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
