import { Hammer } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { useTranslate } from '#/lib/i18n/context'
import { startSmashing } from '#/lib/smash/store'

// onPicked closes the menu holding this row, which would otherwise sit open
// under the overlay.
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
