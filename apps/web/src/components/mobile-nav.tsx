import { Link } from '@tanstack/react-router'
import { AddEventControl } from '#/components/add-event-dialog'
import { BOTTOM_NAV, tabSearch } from '#/lib/nav/items'
import { SAFE_AREA_BOTTOM, SAFE_AREA_INLINE } from '#/lib/safe-area'
import { cn } from '#/lib/utils'
import { useTranslate } from '#/lib/i18n/context'

// Active color rides a data-status variant instead of activeProps: the
// router concatenates className with activeProps.className, and the base
// text-muted-foreground would win the Tailwind cascade over an appended
// text-foreground, leaving no visible active state.
const ITEM_CLASS =
  'flex flex-col items-center gap-1 pb-1 pt-2 text-[10px] font-medium text-muted-foreground transition hover:text-foreground data-[status=active]:text-foreground'

// Mobile/tablet bottom tab bar: For You · Activity · Saved · Map · Search
// (VEN-990, Saved added and Search moved to the end by VEN-1000). It is the
// whole nav below lg — the header's tab row hides there — so every tab points
// at a live route and nothing is a placeholder.
//
// `to="/"` needs no exact match: the router's prefix test requires the next
// character to be '/', so the root path only lights up on the root.
//
// Columns come from the model's length rather than a `grid-cols-N` class:
// Tailwind can only see literal class names, so a fifth destination would
// silently wrap onto a second row — and the footer clears one row of bar.
//
// The safe-area paddings are what `bottom-0` means on a phone whose screen
// runs past its chrome (VEN-1079): the document covers the display now, so
// the bar reaches the real bottom edge and the labels would sit under the
// home indicator — or, in landscape, the first tab under the notch — without
// them. They pad against 0 everywhere there is no inset. The bar's own
// height grows by the bottom one, which is why the footer's clearance is
// stated next to them in lib/safe-area.ts rather than here.

// The compose plus, which is a cell of this bar for a signed-in viewer and not
// a destination — so it stays out of BOTTOM_NAV, which is the model of where
// the tabs go. It wears the cell's own class, glyph included: the header row
// hides below lg, and without this there is no way to add an event on a phone.
const PLUS_CLASS = `${ITEM_CLASS} [&_svg]:size-5`

// Every label is bounded by its own track. Six cells leave 53px each at 320px,
// which measured out as fitting every catalog's words with ~10px to spare —
// but the words are translated, so the next one to be rewritten must clip
// rather than widen the document and drag this fixed bar out with it.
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
