import { LocateFixedIcon, LoaderCircleIcon } from 'lucide-react'
import { Button } from '#/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '#/components/ui/dialog'
import { useTranslate } from '#/lib/i18n/context'

// The sentence in front of the browser's permission prompt (VEN-1063).
//
// The browser's own prompt is one line we neither write nor can add to — it
// names the origin and asks. Everything a viewer needs to decide (that the
// coordinates never leave their browser, that nothing is stored on our side,
// that it only narrows the search) has to be said before it opens, which is
// what this is for.
//
// Presentational on purpose: who may be asked is shouldPromptForLocation's
// call and the request itself is useLocateMe's, so this one can be rendered
// straight in a test and read for its copy.
export function LocationConsentDialog({
  open,
  locating,
  geoError,
  onConfirm,
  onDismiss,
}: {
  open: boolean
  // The browser's prompt is open and unanswered.
  locating: boolean
  geoError: string | null
  onConfirm: () => void
  onDismiss: () => void
}) {
  const t = useTranslate()
  return (
    // Every other way out of a modal — Escape, the overlay, a swipe back — is
    // the same answer as Not now, so they all land on onDismiss rather than
    // leaving the flag unwritten and the dialog due to reappear.
    <Dialog open={open} onOpenChange={(next) => next || onDismiss()}>
      <DialogContent>
        <DialogTitle>{t('location.title')}</DialogTitle>
        <DialogDescription>{t('location.body')}</DialogDescription>
        {/* aria-live, because this is also where a denial is reported: the
            text changes under a viewer whose focus is still on the button
            they just pressed. */}
        <p className="text-sm" aria-live="polite">
          {geoError ? (
            <span className="text-destructive" role="alert">
              {geoError}
            </span>
          ) : (
            <span className="text-muted-foreground">
              {t('location.permissionNote')}
            </span>
          )}
        </p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="ghost" onClick={onDismiss}>
            {t('common.notNow')}
          </Button>
          {/* Disabled while the browser's prompt is up: a second press would
              start a second request, and useLocateMe retires the first — so
              the reply the viewer is answering right now would be the one
              dropped. */}
          <Button onClick={onConfirm} disabled={locating}>
            {locating ? (
              <LoaderCircleIcon className="animate-spin" aria-hidden />
            ) : (
              <LocateFixedIcon aria-hidden />
            )}
            {locating
              ? t('location.waiting')
              : geoError
                ? t('common.tryAgain')
                : t('location.share')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
