import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useRouter, useRouterState } from '@tanstack/react-router'
import { LogOut } from 'lucide-react'
import { CityFilter } from '#/components/city-filter'
import { SmashMenuItem } from '#/components/smash-menu-item'
import { ThemeMenuItem } from '#/components/theme-menu-item'
import { Button } from '#/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '#/components/ui/popover'
import { VenueMark } from '#/components/venue-mark'
import {
  accountDisplayName,
  accountInitial,
  accountLabel,
} from '#/lib/auth/display'
import { logout } from '#/lib/auth/functions'
import { resetSessionQuery } from '#/lib/auth/session-query'
import { BRAND_NAME } from '#/lib/brand'
import { HEADER_NAV, tabSearch } from '#/lib/nav/items'
import { useTranslate } from '#/lib/i18n/context'
import { clearLocationSelection } from '#/lib/events/location-selection'
import { clearSavedPicks } from '#/lib/onboarding/first-run'
import type { SessionUser } from '#/lib/auth/app-session'

// Shell nav per App View v0: brand word on the left, flat tab row, account
// affordance on the right. Every tab is a link to a route — Saved was the last
// muted placeholder in here and has a page of its own since VEN-1000, so the
// row renders from the shared model alone and there is no second list to drift
// from it.
const TAB_CLASS =
  'whitespace-nowrap font-medium text-muted-foreground transition hover:text-foreground'
const TAB_ACTIVE_CLASS =
  'font-medium text-foreground underline decoration-2 underline-offset-8'

// Where a sign-in belongs is signInLanding's answer, asked by the login page on
// submit (VEN-1101) — so this button states no destination and the viewer is not
// returned to the page they pressed it on. That used to be `returnTo:
// location.href`, and the page it most often sent them back to was the search
// page, which the landing gate sends every onboarded signed-out visitor to.
//
// /welcome is the one exception, and has to be: it writes each pick as it is
// made, so a viewer who answered step 1 reads as set up to signInLanding and
// would land on For You with the rest of the flow skipped — while this button
// sits directly above a sign-in card on that page whose whole promise is
// coming right back. /saved's link carries its own for the same reason.
const WELCOME_RETURN = { returnTo: '/welcome' } as const

// Its own component, subscribed to one boolean rather than to the location:
// crossing into or out of /welcome re-renders this button, where reading
// `location.href` in SiteHeader re-rendered the whole bar on every navigation.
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

// The account control is the avatar alone on a phone (VEN-990) — the name and
// handle would crowd out the brand word. Handle and sign-out live in the
// popover at every width rather than in a second mobile-only layout, so there
// is one way out of the session to keep working.
function AccountMenu({ user }: { user: SessionUser }) {
  const t = useTranslate()
  const router = useRouter()
  const queryClient = useQueryClient()
  // Keyed by URL, not a bare boolean: a profile change swaps the avatar
  // while this stays mounted, and the new one deserves its own chance. It
  // does not retry the same URL — the header never unmounts, so a blip keeps
  // the initial until the next document load. Accepted: the fallback is the
  // same working, labelled control, and re-requesting an image that just
  // failed would flicker it for everyone to fix a transient case.
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null)
  // Controlled so a row that opens something over the top of this menu can
  // shut it on the way — see SmashMenuItem, whose overlay would otherwise
  // leave the menu sitting open underneath it.
  const [menuOpen, setMenuOpen] = useState(false)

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
      // The persisted location selection is the same class of pick, in its
      // own store (a cookie — see location-selection.ts): without this, the
      // restore would hand the next viewer the previous one's city.
      clearLocationSelection()
    } catch (error) {
      console.error('sign out failed', error)
    } finally {
      // The session lives in the query cache now (sessionQuery, staleTime
      // Infinity), so the invalidation below would otherwise be answered
      // from it and the header would keep the account menu up. Reset either
      // way: a failed logout just re-reads the still-live session.
      resetSessionQuery(queryClient)
      // Re-run loaders either way so the header reflects the real
      // session state instead of silently doing nothing.
      await router.invalidate()
    }
  }

  const label = accountLabel(user)
  const name = accountDisplayName(user)
  // The exact value the render compares against — `img.src` is resolved to
  // an absolute URL, so recording that instead could never match.
  const url = user.avatarUrl

  return (
    <Popover open={menuOpen} onOpenChange={setMenuOpen}>
      <PopoverTrigger
        className="flex items-center gap-2 rounded-full text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        // Leads with the visible label, so the accessible name contains what
        // a viewer reads at sm and up (WCAG 2.5.3) — speech control can say
        // it. Below sm nothing is written, and this is the control's name.
        aria-label={t('header.accountMenu', { label })}
      >
        {/* The initial is not just the no-avatar case: below sm this image is
            the whole control, so a stale blob URL would otherwise leave a
            blank ring as the only route to Sign out. The ref matters as much
            as onError — this header is server-rendered, so a dead URL has
            already failed by the time React attaches a listener, and React
            does not replay the event. A finished load with no intrinsic
            width is that failure. */}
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
        // Never photographed into smash mode's glass (VEN-1073): captureFilter
        // drops any data-smash subtree. SmashMenuItem shuts this menu and
        // enters the mode in the same click, and Radix keeps the content
        // mounted for its fade — so the screenshot is taken while a half-faded
        // account menu is still on screen, and without this the ghost of it is
        // baked into the page as it breaks.
        data-smash="menu"
      >
        <div className="px-2 py-1.5">
          {/* Only when it says something the handle below doesn't: without a
              display name accountLabel *is* the handle. */}
          {name ? <p className="truncate text-sm font-medium">{name}</p> : null}
          <p
            className="truncate text-xs text-muted-foreground"
            title={user.did}
          >
            @{user.handle}
          </p>
        </div>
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
        {/* Mark then wordmark, as one link home (VEN-1015). The mark is
            `shrink-0` because the row is a flex container and a phone has
            nothing to spare: left to itself the rings would squash into an
            ellipse before the words gave up a pixel. The words stay
            breakable — the name has spaces to wrap at, and the fixed bottom
            bar below lg is measured against whatever the widest unbreakable
            run on the page is (VEN-990). Since VEN-1095 the name is short
            enough that it should not come to that on any real width.

            `text-base` is the scale's `text-md` step — 16px; this theme
            spells it Tailwind's way rather than declaring a second name for
            a size Tailwind already has (see the scale in styles.css). The
            bar used to set the wordmark on `text-lg`, which here is the
            design's 24px and read louder than the nav beside it (VEN-1046). */}
        <Link
          to="/"
          className="flex items-center gap-2 font-display text-base font-bold tracking-tight text-foreground"
        >
          <VenueMark className="size-6 shrink-0" />
          {BRAND_NAME}
        </Link>
        {/* Below lg the bottom tab bar is the nav, so this row hides rather
            than competing with it for a phone's width (VEN-990). The two rows
            read the same model in #/lib/nav/items. */}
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
        </nav>
        <div className="ml-auto flex min-w-0 items-center gap-3 lg:gap-12">
          <CityFilter signedIn={user !== null} />
          {user ? <AccountMenu user={user} /> : <SignInButton />}
        </div>
      </div>
    </header>
  )
}
