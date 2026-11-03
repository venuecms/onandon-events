import { Link } from '@tanstack/react-router'
import { toEventFilters } from '#/lib/events/filter'
import { BOTTOM_NAV } from '#/lib/nav/items'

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
export function MobileNav() {
  return (
    <nav
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-40 grid border-t border-border/60 bg-background/95 backdrop-blur lg:hidden"
      style={{
        gridTemplateColumns: `repeat(${BOTTOM_NAV.length}, minmax(0, 1fr))`,
      }}
    >
      {BOTTOM_NAV.map((item) => (
        <Link
          key={item.to}
          to={item.to}
          search={item.carriesSearch ? toEventFilters : undefined}
          activeOptions={item.activeOptions}
          className={ITEM_CLASS}
        >
          <item.icon className="size-5" aria-hidden />
          {item.label}
        </Link>
      ))}
    </nav>
  )
}
