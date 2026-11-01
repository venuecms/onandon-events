import { Link, useRouter, useRouterState } from '@tanstack/react-router'
import { LogOut } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { logout } from '#/lib/auth/functions'
import { clearSavedPicks } from '#/lib/onboarding/first-run'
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
      // The device-local discovery picks belong to the account that just
      // left (they were saved to it from /welcome); the next viewer on a
      // shared browser must not inherit them — or upload them to their own
      // account. Only after a successful logout: a failed one leaves the
      // viewer signed in, and wiping their picks then would lose state for
      // nothing.
      clearSavedPicks()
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
  // Signing in from anywhere should land the viewer back where they were —
  // the same returnTo the onboarding flow uses. The login page's sanitizer
  // drops unusable values (including /login itself, which would loop).
  const returnTo = useRouterState({
    select: (state) => state.location.href,
  })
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
          {/* For You leads: it is the landing page, so the first tab is also
              where the brand word goes (VEN-975). All Events and Map read the
              same filter params, so switching between those two carries the
              current search across rather than silently resetting it — For You
              takes none. */}
          <Link
            to="/"
            className={TAB_CLASS}
            activeProps={{ className: TAB_ACTIVE_CLASS }}
          >
            For You
          </Link>
          <Link
            to="/events"
            search={true}
            className={TAB_CLASS}
            activeProps={{ className: TAB_ACTIVE_CLASS }}
          >
            All Events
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
              <Link to="/login" search={{ returnTo }}>
                Sign in
              </Link>
            </Button>
          )}
        </div>
      </div>
    </header>
  )
}
