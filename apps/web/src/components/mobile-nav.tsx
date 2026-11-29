import { Link } from '@tanstack/react-router'
import { AddEventControl } from '#/components/add-event-dialog'
import { BOTTOM_NAV, tabSearch } from '#/lib/nav/items'
import { SAFE_AREA_BOTTOM, SAFE_AREA_INLINE } from '#/lib/safe-area'
import { cn } from '#/lib/utils'
import { useTranslate } from '#/lib/i18n/context'

// A data-status variant, not activeProps: the router appends activeProps'
// className, which loses the cascade to the base text-muted-foreground.
const ITEM_CLASS =
  'flex flex-col items-center gap-1 pb-1 pt-2 text-[10px] font-medium text-muted-foreground transition hover:text-foreground data-[status=active]:text-foreground'

// Columns from the model's length: Tailwind can't see a computed `grid-cols-N`.
// The footer's clearance for this bar is stated in lib/safe-area.ts.

const PLUS_CLASS = `${ITEM_CLASS} [&_svg]:size-5`

// Bounded per track: a long translated label would widen the document.
const LABEL_CLASS = 'w-full truncate text-center'

export function MobileNav({ signedIn }: { signedIn: boolean }) {
  const t = useTranslate()
  const columns = BOTTOM_NAV.length + (signedIn ? 1 : 0)
  return (
    <nav
      aria-label={t('nav.primary')}
      className={cn(
        'fixed inset-x-0 bottom-0 z-40 grid border-t border-border/60 bg-background/95 backdrop-blur lg:hidden',
        SAFE_AREA_BOTTOM,
        SAFE_AREA_INLINE,
      )}
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {BOTTOM_NAV.map((item) => (
        <Link
          key={item.to}
          to={item.to}
          search={tabSearch(item)}
          activeOptions={item.activeOptions}
          className={ITEM_CLASS}
        >
          <item.icon className="size-5" aria-hidden />
          <span className={LABEL_CLASS}>{t(item.labelKey)}</span>
        </Link>
      ))}
      {signedIn ? (
        <AddEventControl className={PLUS_CLASS}>
          <span className={LABEL_CLASS}>{t('nav.add')}</span>
        </AddEventControl>
      ) : null}
    </nav>
  )
}
