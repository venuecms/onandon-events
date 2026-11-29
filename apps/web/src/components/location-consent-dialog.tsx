import { LocateFixedIcon, LoaderCircleIcon } from 'lucide-react'
import { Button } from '#/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '#/components/ui/dialog'
import { useTranslate } from '#/lib/i18n/context'

export function LocationConsentDialog({
  open,
  locating,
  geoError,
  onConfirm,
  onDismiss,
}: {
  open: boolean
  locating: boolean
  geoError: string | null
  onConfirm: () => void
  onDismiss: () => void
}) {
  const t = useTranslate()
  return (
    // Escape, the overlay and swipe-back all mean Not now, so they must write
    // the flag too.
    <Dialog open={open} onOpenChange={(next) => next || onDismiss()}>
      <DialogContent>
        <DialogTitle>{t('location.title')}</DialogTitle>
        <DialogDescription>{t('location.body')}</DialogDescription>
        {/* aria-live: a denial is reported here while focus is still on the
            button. */}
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
          {/* A second press would start a second request, and useLocateMe
              retires the first. */}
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
