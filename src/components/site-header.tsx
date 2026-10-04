import { Link, useRouter } from '@tanstack/react-router'
import { LogOut } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { logout } from '#/lib/auth/functions'
import type { SessionUser } from '#/lib/auth/app-session'

// Shell nav per App View v0: brand word on the left, flat tab row, account
// affordance on the right. Tabs whose features are still in flight (Saved)
// render as muted placeholders instead of dead links.
const UPCOMING_TABS = ['Saved'] as const

// whitespace-nowrap: the nav is a min-w-0 flex row inside a fixed-height
// header, and three tabs on a narrow phone would otherwise wrap mid-label.
const TAB_CLASS =
  'whitespace-nowrap font-medium text-muted-foreground transition hover:text-foreground'
const TAB_ACTIVE_CLASS =
  'font-medium text-foreground underline decoration-2 underline-offset-8'

function AccountMenu({ user }: { user: SessionUser }) {
  const router = useRouter()

  async function handleSignOut() {
    try {
      await logout()
    } catch (error) {
      console.error('sign out failed', error)
    } finally {
      // Re-run loaders either way so the header reflects the real
      // session state instead of silently doing nothing.
      await router.invalidate()
    }
  }

  return (
    <div className="flex items-center gap-2">
      <span className="flex items-center gap-2 text-sm" title={user.did}>
        {user.avatarUrl ? (
          <img
            src={user.avatarUrl}
            alt=""
            className="size-6 rounded-full object-cover"
          />
        ) : null}
        <span className="hidden font-medium sm:inline">
          {user.displayName ?? user.handle}
        </span>
        <span className="text-muted-foreground">@{user.handle}</span>
      </span>
      <Button
        variant="ghost"
        size="icon"
        onClick={handleSignOut}
        aria-label="Sign out"
      >
        <LogOut className="size-4" aria-hidden />
      </Button>
    </div>
  )
}

export function SiteHeader({ user }: { user: SessionUser | null }) {
  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-background/90 backdrop-blur">
      <div className="mx-auto flex h-16 w-full max-w-[1400px] items-center gap-8 px-4 sm:px-6">
        <Link
          to="/"
          className="font-display text-lg font-bold tracking-tight text-foreground"
        >
          atoll.events
        </Link>
        <nav className="flex min-w-0 items-center gap-5 text-sm sm:gap-6">
          {/* All Events and Map read the same filter params, so switching
              between them carries the current search across rather than
              silently resetting it. /feed takes no filters. */}
          <Link
            to="/"
            search={true}
            className={TAB_CLASS}
            activeProps={{ className: TAB_ACTIVE_CLASS }}
          >
            All Events
          </Link>
          <Link
            to="/feed"
            className={TAB_CLASS}
            activeProps={{ className: TAB_ACTIVE_CLASS }}
          >
            For You
          </Link>
          <Link
            to="/map"
            search={true}
            className={TAB_CLASS}
            activeProps={{ className: TAB_ACTIVE_CLASS }}
          >
            Map
          </Link>
          {UPCOMING_TABS.map((label) => (
            <span
              key={label}
              className="hidden cursor-default text-muted-foreground/60 sm:inline"
              title="Coming soon"
            >
              {label}
            </span>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          {user ? (
            <AccountMenu user={user} />
          ) : (
            <Button
              variant="secondary"
              size="sm"
              className="rounded-full"
              asChild
            >
              <Link to="/login">Sign in</Link>
            </Button>
          )}
        </div>
      </div>
    </header>
  )
}
