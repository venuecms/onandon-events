import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useRouter, useRouterState } from '@tanstack/react-router'
import { LogOut } from 'lucide-react'
import { AddEventControl } from '#/components/add-event-dialog'
import { CityFilter } from '#/components/city-filter'
import { ImagesMenuItem } from '#/components/images-menu-item'
import { SmashMenuItem } from '#/components/smash-menu-item'
import { ThemeMenuItem } from '#/components/theme-menu-item'
import { Button } from '#/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '#/components/ui/popover'
import {
  accountDisplayName,
  accountInitial,
  accountLabel,
} from '#/lib/auth/display'
import { logout } from '#/lib/auth/api'
import { resetSessionQuery } from '#/lib/auth/session-query'
import { BRAND_NAME_WITHOUT_COMPANY, COMPANY_NAME } from '#/lib/brand'
import { clearFeedView } from '#/lib/curation/feed-view'
import { HEADER_NAV, tabSearch } from '#/lib/nav/items'
import { useTranslate } from '#/lib/i18n/context'
import { clearLocationSelection } from '#/lib/events/location-selection'
import { clearSavedPicks } from '#/lib/onboarding/first-run'
import type { SessionUser } from '@onandon/events-contracts'

const TAB_CLASS =
  'whitespace-nowrap font-medium text-muted-foreground transition hover:text-foreground'
const TAB_ACTIVE_CLASS =
  'font-medium text-foreground underline decoration-2 underline-offset-8'

const TAB_PLUS_CLASS = `${TAB_CLASS} [&_svg]:size-4`

// /welcome writes each pick as it is made, so signInLanding would skip the rest
// of the flow.
const WELCOME_RETURN = { returnTo: '/welcome' } as const

// Subscribed to one boolean: reading `location.href` in SiteHeader re-rendered
// it on every navigation.
function SignInButton() {
  const t = useTranslate()
  const onWelcome = useRouterState({
    select: (state) => state.location.pathname === '/welcome',
  })
  return (
    <Button variant="secondary" size="sm" asChild>
      <Link to="/login" search={onWelcome ? WELCOME_RETURN : undefined}>
        {t('common.signIn')}
      </Link>
    </Button>
  )
}

function AccountMenu({ user }: { user: SessionUser }) {
  const t = useTranslate()
  const router = useRouter()
  const queryClient = useQueryClient()
  // Keyed by URL so a new avatar gets its own chance; a failed URL isn't
  // retried.
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)

  async function handleSignOut() {
    try {
      await logout()
      // Only after a successful logout: a failed one leaves the viewer signed
      // in.
      clearSavedPicks()
      clearLocationSelection()
      clearFeedView()
    } catch (error) {
      console.error('sign out failed', error)
    } finally {
      // Or the invalidation is answered from the cached session (staleTime
      // Infinity).
      resetSessionQuery(queryClient)
      await router.invalidate()
    }
  }

  const label = accountLabel(user)
  const name = accountDisplayName(user)
  // `img.src` is resolved to an absolute URL, so it could never match.
  const url = user.avatarUrl

  return (
    <Popover open={menuOpen} onOpenChange={setMenuOpen}>
      <PopoverTrigger
        className="flex items-center gap-2 rounded-full text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        aria-label={t('header.accountMenu', { label })}
      >
        {/* The ref check matters: the header is SSR'd, so a dead URL fails
            before onError is attached. */}
        {url && url !== failedAvatarUrl ? (
          <img
            src={url}
            alt=""
            ref={(node) => {
              if (node?.complete && node.naturalWidth === 0) {
                setFailedAvatarUrl(url)
              }
            }}
            onError={() => setFailedAvatarUrl(url)}
            className="size-8 rounded-full object-cover ring-1 ring-border"
          />
        ) : (
          <span
            aria-hidden
            className="flex size-8 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground ring-1 ring-border"
          >
            {accountInitial(user)}
          </span>
        )}
        <span className="hidden max-w-[12rem] truncate font-medium sm:inline">
          {label}
        </span>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-56 p-2"
        // captureFilter drops data-smash subtrees; Radix keeps this mounted for
        // its fade.
        data-smash="menu"
      >
        <div className="px-2 py-1.5">
          {name ? <p className="truncate text-sm font-medium">{name}</p> : null}
          <p
            className="truncate text-xs text-muted-foreground"
            title={user.did}
          >
            @{user.handle}
          </p>
        </div>
        <ImagesMenuItem />
        <ThemeMenuItem />
        <SmashMenuItem onPicked={() => setMenuOpen(false)} />
        <Button
          variant="ghost"
          size="sm"
          className="w-full justify-start"
          onClick={handleSignOut}
        >
          <LogOut className="size-4" aria-hidden />
          {t('common.signOut')}
        </Button>
      </PopoverContent>
    </Popover>
  )
}

export function SiteHeader({ user }: { user: SessionUser | null }) {
  const t = useTranslate()
  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-background/90 backdrop-blur">
      <div className="mx-auto flex h-16 w-full max-w-[1400px] items-center gap-3 px-4 sm:gap-8 sm:px-6">
        <Link
          to="/"
          className="flex items-center gap-2 font-display text-base font-bold tracking-tight text-foreground"
        >
          <img
            src="/onandon-logo-horizontal--black.png"
            alt={COMPANY_NAME}
            width={61}
            height={24}
            className="h-6 w-auto shrink-0 dark:hidden"
          />
          <img
            src="/onandon-logo-horizontal--white.png"
            alt={COMPANY_NAME}
            width={61}
            height={24}
            className="hidden h-6 w-auto shrink-0 dark:block"
          />
          {BRAND_NAME_WITHOUT_COMPANY}
        </Link>
        <nav className="hidden min-w-0 items-center gap-6 text-sm lg:flex">
          {HEADER_NAV.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              search={tabSearch(item)}
              activeOptions={item.activeOptions}
              className={TAB_CLASS}
              activeProps={{ className: TAB_ACTIVE_CLASS }}
            >
              {t(item.labelKey)}
            </Link>
          ))}
          {user ? <AddEventControl className={TAB_PLUS_CLASS} /> : null}
        </nav>
        <div className="ml-auto flex min-w-0 items-center gap-3 lg:gap-12">
          <CityFilter signedIn={user !== null} />
          {user ? <AccountMenu user={user} /> : <SignInButton />}
        </div>
      </div>
    </header>
  )
}
