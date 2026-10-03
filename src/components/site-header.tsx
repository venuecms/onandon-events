import { Link } from '@tanstack/react-router'
import { Button } from '#/components/ui/button'

// Shell nav per App View v0: brand word on the left, flat tab row, account
// affordance on the right. Tabs whose features are still in flight (Saved,
// Map) render as muted placeholders instead of dead links.
const UPCOMING_TABS = ['Saved', 'Map'] as const

export function SiteHeader() {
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
          <Link
            to="/"
            className="font-medium text-muted-foreground transition hover:text-foreground"
            activeProps={{
              className:
                'font-medium text-foreground underline decoration-2 underline-offset-8',
            }}
          >
            All Events
          </Link>
          <Link
            to="/feed"
            className="font-medium text-muted-foreground transition hover:text-foreground"
            activeProps={{
              className:
                'font-medium text-foreground underline decoration-2 underline-offset-8',
            }}
          >
            For You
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
          <Button
            variant="secondary"
            size="sm"
            className="rounded-full"
            disabled
            title="ATProto login coming soon"
          >
            Sign in
          </Button>
        </div>
      </div>
    </header>
  )
}
