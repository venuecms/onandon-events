import { Link } from '@tanstack/react-router'
import { Waves } from 'lucide-react'
import { Button } from '#/components/ui/button'

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-4 px-4">
        <Link to="/" className="flex items-center gap-2 font-semibold">
          <Waves className="size-5" aria-hidden />
          <span className="tracking-tight">atoll.events</span>
        </Link>
        <nav className="flex items-center gap-2">
          <Button asChild variant="ghost" size="sm">
            <Link to="/">Events</Link>
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled
            title="ATProto login coming soon"
          >
            Sign in
          </Button>
        </nav>
      </div>
    </header>
  )
}
