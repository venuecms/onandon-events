import { createFileRoute, redirect } from '@tanstack/react-router'
import { AtSign, Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { PanelSkeleton } from '#/components/skeletons'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import { track } from '#/lib/analytics/client'
import { hasActiveSession, startAtprotoLogin } from '#/lib/auth/functions'
import { isLoginErrorCode, LOGIN_ERROR_MESSAGES } from '#/lib/auth/login-errors'
import { sanitizeReturnTo } from '#/lib/auth/return-to'
import type { LoginErrorCode } from '#/lib/auth/login-errors'

interface LoginSearch {
  error?: LoginErrorCode
  // Sanitized app-internal path to land on after sign-in — onboarding sends
  // viewers here mid-flow and needs them back where they left off.
  returnTo?: string
}

export const Route = createFileRoute('/login')({
  // Unknown ?error= values (the search param is unconstrained on the wire)
  // degrade to the generic oauth message here, so the component only ever
  // sees a valid code. returnTo gets the same treatment: an unusable value
  // degrades to the default landing instead of erroring the login page.
  validateSearch: (search: Record<string, unknown>): LoginSearch => {
    const error =
      typeof search.error === 'string'
        ? isLoginErrorCode(search.error)
          ? search.error
          : 'oauth'
        : undefined
    return { error, returnTo: sanitizeReturnTo(search.returnTo) }
  },
  // Gate on a *working* OAuth session, not the app-session cookie alone:
  // with a dead grant (revoked upstream, lost KV entry) the cookie is still
  // truthy, and redirecting away here would make re-authenticating
  // impossible while every feature renders signed-out.
  beforeLoad: async ({ search }) => {
    if (await hasActiveSession()) {
      // validateSearch already sanitized returnTo to an app-internal path.
      throw redirect({ href: search.returnTo ?? '/' })
    }
  },
  component: Login,
  // No read of its own — but beforeLoad probes the OAuth session before this
  // page is allowed to render, and that probe is a round trip.
  pendingComponent: LoginPending,
})

function LoginPending() {
  return <PanelSkeleton label="sign in" />
}

function Login() {
  const { error: searchError, returnTo } = Route.useSearch()
  const [handle, setHandle] = useState('')
  const [formError, setFormError] = useState<LoginErrorCode | null>(null)
  const [staleSearchError, setStaleSearchError] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const errorKey = formError ?? (staleSearchError ? null : searchError) ?? null
  const errorMessage = errorKey ? LOGIN_ERROR_MESSAGES[errorKey] : null

  // A failed callback lands on /login?error=…, and that param outlives the
  // attempt that produced it. Clearing `formError` alone left the previous
  // failure's message sitting under the input while the viewer typed and
  // submitted again, so one bad attempt read as "every handle I enter is
  // rejected" (VEN-856). Retired in state rather than by rewriting the
  // search param: a navigation per keystroke would re-run `beforeLoad`, and
  // one rejected `hasActiveSession()` would swap the form for the router's
  // error UI and lose what they had typed.
  function startFreshAttempt() {
    setFormError(null)
    setStaleSearchError(true)
  }

  // Returning via the browser Back button from the PDS authorize page
  // restores this page from the bfcache with `submitting` still true —
  // which would leave the form disabled on "Redirecting…" forever.
  useEffect(() => {
    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) setSubmitting(false)
    }
    window.addEventListener('pageshow', onPageShow)
    return () => window.removeEventListener('pageshow', onPageShow)
  }, [])

  async function handleSubmit(submitEvent: React.FormEvent<HTMLFormElement>) {
    submitEvent.preventDefault()
    startFreshAttempt()
    setSubmitting(true)
    // Before the round trip, not after: a successful start navigates away to
    // the viewer's PDS via `window.location.href`, and a capture request
    // fired in the same tick as a full-page navigation is the one most
    // likely to be cancelled before it leaves. The handle is never sent —
    // it identifies the person signing in, which is the whole thing
    // cookieless tracking is for.
    track('sign in started', {})
    try {
      const result = await startAtprotoLogin({ data: { handle, returnTo } })
      if (result.ok) {
        window.location.href = result.url
        return
      }
      setFormError(result.error)
    } catch {
      setFormError('oauth')
    }
    setSubmitting(false)
  }

  return (
    <div className="mx-auto max-w-sm pt-12">
      <div className="rounded-2xl border border-border/60 bg-card p-6 shadow-sm">
        <h1 className="font-display text-xl font-bold tracking-tight">
          Sign in
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Use your Bluesky or AT Protocol handle. You&apos;ll be sent to your
          account host to approve the sign-in.
        </p>
        <form className="mt-5 space-y-3" onSubmit={handleSubmit}>
          <div className="relative">
            <AtSign
              className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              className="pl-8"
              placeholder="handle.bsky.social"
              value={handle}
              onChange={(changeEvent) => {
                setHandle(changeEvent.target.value)
                startFreshAttempt()
              }}
              autoComplete="username"
              disabled={submitting}
            />
          </div>
          {errorMessage ? (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage}
            </p>
          ) : null}
          <Button
            type="submit"
            className="w-full rounded-full"
            disabled={handle.trim() === '' || submitting}
          >
            {submitting ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden />
                Redirecting…
              </>
            ) : (
              'Continue'
            )}
          </Button>
        </form>
      </div>
    </div>
  )
}
