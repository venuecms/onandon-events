import { Link } from '@tanstack/react-router'
import {
  BellIcon,
  CalendarDaysIcon,
  PlusIcon,
  SearchIcon,
  UsersIcon,
} from 'lucide-react'
import { cn } from '#/lib/utils'

// Active color rides a data-status variant instead of activeProps: the
// router concatenates className with activeProps.className, and the base
// text-muted-foreground would win the Tailwind cascade over an appended
// text-foreground, leaving no visible active state.
const ITEM_CLASS =
  'flex flex-col items-center gap-1 pb-1 pt-2 text-[10px] font-medium text-muted-foreground transition hover:text-foreground data-[status=active]:text-foreground'

// Mobile/tablet bottom tab bar per App View v0: Events · Activity ·
// Connections · Search · Add Event. It stays visible through lg, where the
// For You activity column takes over as the route to the feed — below that
// this nav is the only path to /activity. Connections and Add Event are
// still in flight and render as muted placeholders, same convention as the
// desktop header's upcoming tabs. Search points at the events page, which
// carries the search box.
//
// Events is /events, not `/` — that is For You now (VEN-975), reachable here
// through the header's first tab, which stays visible on phones. `exact` keeps
// this tab lit on the listing only, not on every event page under it.
export function MobileNav() {
  return (
    <nav
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-border/60 bg-background/95 backdrop-blur lg:hidden"
    >
      <Link to="/events" className={ITEM_CLASS} activeOptions={{ exact: true }}>
        <CalendarDaysIcon className="size-5" aria-hidden />
        Events
      </Link>
      <Link to="/activity" className={ITEM_CLASS}>
        <BellIcon className="size-5" aria-hidden />
        Activity
      </Link>
      <ComingSoonItem icon={UsersIcon} label="Connections" />
      <Link to="/search" className={ITEM_CLASS}>
        <SearchIcon className="size-5" aria-hidden />
        Search
      </Link>
      <ComingSoonItem icon={PlusIcon} label="Add Event" />
    </nav>
  )
}

function ComingSoonItem({
  icon: Icon,
  label,
}: {
  icon: typeof UsersIcon
  label: string
}) {
  return (
    <span
      className={cn(ITEM_CLASS, 'cursor-default text-muted-foreground/50')}
      title="Coming soon"
    >
      <Icon className="size-5" aria-hidden />
      {label}
    </span>
  )
}
