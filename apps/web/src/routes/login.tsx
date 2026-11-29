import { createFileRoute, redirect } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { AtSign, ExternalLink, Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import {
  HandleSuggestionList,
  suggestionOptionId,
} from '#/components/handle-suggestions'
import { PanelSkeleton } from '#/components/skeletons'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import { track } from '#/lib/analytics/client'
import { hasActiveSession, startAtprotoLogin } from '#/lib/auth/api'
import {
  TYPEAHEAD_DEBOUNCE_MS,
  handleTypeaheadQuery,
  normalizeHandleQuery,
} from '#/lib/auth/handle-typeahead'
import { isLoginErrorCode, LOGIN_ERROR_KEYS } from '#/lib/auth/login-errors'
import { sanitizeReturnTo } from '#/lib/auth/return-to'
import { SIGNUP_PROVIDERS } from '#/lib/auth/signup-providers'
import { readWelcomeGate, signInLanding } from '#/lib/onboarding/first-run'
import { useDebouncedValue } from '#/lib/use-debounced-value'
import type { HandleSuggestion } from '#/lib/auth/handle-typeahead'
import type { LoginErrorCode } from '#/lib/auth/login-errors'
import { useTranslate } from '#/lib/i18n/context'

interface LoginSearch {
  error?: LoginErrorCode
  // Sanitized app-internal path to land on after sign-in, set by the links that
  // mean a specific page: onboarding sends viewers here mid-flow, and /saved is
  // the list they asked for. Absent otherwise.
  returnTo?: string
}

export const Route = createFileRoute('/login')({
  // Unknown ?error= values degrade to the generic oauth message here, so the
  // component only ever sees a valid code. returnTo gets the same treatment.
  validateSearch: (search: Record<string, unknown>): LoginSearch => {
    const error =
      typeof search.error === 'string'
        ? isLoginErrorCode(search.error)
          ? search.error
          : 'oauth'
        : undefined
    return { error, returnTo: sanitizeReturnTo(search.returnTo) }
  },
  // Gate on a *working* OAuth session, not the app-session cookie alone: with a
  // dead grant the cookie is still truthy, and redirecting away here would make
  // re-authenticating impossible while every feature renders signed-out.
  beforeLoad: async ({ search }) => {
    // A failed probe renders the form rather than rejecting the route: this is
    // the one page that can repair a session, and an API this request could
    // not reach is exactly when a viewer needs to sign in again.
    if (await hasActiveSession().catch(() => false)) {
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
  return <PanelSkeleton label="skeleton.signIn" />
}

const TYPEAHEAD_LISTBOX_ID = 'login-handle-suggestions'

// Module-level so the no-data renders share one identity: a fresh [] per render
// would re-fire the highlight-reset effect below on every keystroke.
const NO_SUGGESTIONS: HandleSuggestion[] = []

function Login() {
  const t = useTranslate()
  const { error: searchError, returnTo } = Route.useSearch()
  const [handle, setHandle] = useState('')
  const [formError, setFormError] = useState<LoginErrorCode | null>(null)
  const [staleSearchError, setStaleSearchError] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const errorKey = formError ?? (staleSearchError ? null : searchError) ?? null
  const errorMessage = errorKey ? t(LOGIN_ERROR_KEYS[errorKey]) : null

  // The handle autocomplete. The input stays the source of truth — a pasted or
  // hand-typed handle that never matches a suggestion submits exactly as
  // before. Debounced, since each distinct key is a cache entry and (cold) a
  // request.
  const debouncedHandle = useDebouncedValue(handle, TYPEAHEAD_DEBOUNCE_MS)
  // Closed is a viewer decision (Escape, a pick, leaving the field), reopened
  // by typing — not by new results arriving, which would pop the list back over
  // a form the viewer already dismissed.
  const [listOpen, setListOpen] = useState(false)
  const [highlighted, setHighlighted] = useState(-1)
  // `enabled` narrowed from the builder's own answer rather than re-deriving
  // the term rule here. With the list closed there is nothing a response could
  // be shown in, and reopening is free inside the query's own staleTime.
  const typeahead = handleTypeaheadQuery(debouncedHandle)
  const { data: suggestions = NO_SUGGESTIONS, isPlaceholderData } = useQuery({
    ...typeahead,
    enabled: typeahead.enabled === true && listOpen && !submitting,
  })
  // The current *input*, not the debounced term: keepPreviousData holds the
  // previous term's rows while the next resolves, which is right mid-word and
  // wrong once the field is cleared — the old list would sit over text it no
  // longer matches, and Enter would fill an unrelated handle.
  const listVisible =
    listOpen && suggestions.length > 0 && normalizeHandleQuery(handle) !== null
  // New results replace the rows under the highlight, so it does not survive
  // them: an index into the old list would point Enter at whatever occupies it
  // now.
  useEffect(() => {
    setHighlighted(-1)
  }, [suggestions])

  // A failed callback lands on /login?error=…, and that param outlives the
  // attempt that produced it, so one bad attempt read as "every handle I enter
  // is rejected". Retired in state rather than by rewriting the search param: a
  // navigation per keystroke would re-run `beforeLoad` and could lose the
  // input.
  function startFreshAttempt() {
    setFormError(null)
    setStaleSearchError(true)
  }

  // Returning via Back from the PDS authorize page restores this page from the
  // bfcache with `submitting` still true, which would disable the form forever.
  useEffect(() => {
    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) setSubmitting(false)
    }
    window.addEventListener('pageshow', onPageShow)
    return () => window.removeEventListener('pageshow', onPageShow)
  }, [])

  // The one way the list closes, so no close path can forget the highlight and
  // leave a stale index for the next reader.
  function closeList() {
    setListOpen(false)
    setHighlighted(-1)
  }

  function pickSuggestion(suggestion: HandleSuggestion) {
    setHandle(suggestion.handle)
    closeList()
    startFreshAttempt()
  }

  function onHandleKeyDown(keyEvent: React.KeyboardEvent<HTMLInputElement>) {
    // Mid-IME-composition the same keys drive the candidate window — the
    // appview matches display names, so composed input is a supported way to
    // search — and hijacking them would replace half-composed text with an
    // unrelated pick.
    if (keyEvent.nativeEvent.isComposing) return
    if (keyEvent.key === 'Escape') {
      // `listOpen`, not `listVisible`: an Escape during the debounce window is
      // still a dismissal, and dropping it would pop the list open over a field
      // the viewer already said no to. preventDefault only when something
      // showed.
      if (listVisible) keyEvent.preventDefault()
      if (listOpen) closeList()
      return
    }
    if (keyEvent.key === 'ArrowDown' || keyEvent.key === 'ArrowUp') {
      if (!listVisible) return
      keyEvent.preventDefault()
      const delta = keyEvent.key === 'ArrowDown' ? 1 : -1
      setHighlighted((prev) => {
        const count = suggestions.length
        // From "nothing highlighted", Down enters at the top and Up at the
        // bottom; after that the highlight wraps.
        if (prev < 0) return delta === 1 ? 0 : count - 1
        return (prev + delta + count) % count
      })
      return
    }
    // The upper bound is not decoration: fresh results can arrive shorter than
    // the list the highlight was set on.
    if (
      keyEvent.key === 'Enter' &&
      listVisible &&
      highlighted >= 0 &&
      highlighted < suggestions.length
    ) {
      // This Enter is "take the suggestion", not "submit": the next one, with
      // the list closed, submits as usual.
      keyEvent.preventDefault()
      pickSuggestion(suggestions[highlighted])
    }
  }

  async function handleSubmit(submitEvent: React.FormEvent<HTMLFormElement>) {
    submitEvent.preventDefault()
    startFreshAttempt()
    closeList()
    setSubmitting(true)
    // Before the round trip, not after: a successful start navigates away via
    // `window.location.href`, and a capture fired in the same tick as a
    // full-page navigation is the one most likely to be cancelled. The handle
    // is never sent.
    track('sign in started', {})
    try {
      // `returnTo` is set only by the links that mean a specific page. Every
      // other sign-in lands on the page an account is for — For You — or on
      // setup if this device has never been through it. Decided here rather
      // than in validateSearch or beforeLoad because the gate is localStorage
      // and a server render has none of it. The API re-sanitizes whatever it
      // is handed, so a path from here is held to the same rule.
      const result = await startAtprotoLogin({
        handle,
        returnTo: returnTo ?? signInLanding(readWelcomeGate()),
      })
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
          {t('login.title')}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('login.body')}</p>
        <form className="mt-5 space-y-3" onSubmit={handleSubmit}>
          <div className="relative">
            <AtSign
              className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              className="pl-8"
              placeholder={t('login.handlePlaceholder')}
              value={handle}
              onChange={(changeEvent) => {
                setHandle(changeEvent.target.value)
                setListOpen(true)
                setHighlighted(-1)
                startFreshAttempt()
              }}
              onKeyDown={onHandleKeyDown}
              onBlur={() => {
                // The listbox preventDefaults its mousedown, so a pick never
                // reaches this; anything else leaving the field closes the
                // list.
                closeList()
              }}
              role="combobox"
              aria-expanded={listVisible}
              // Only while the listbox exists: a permanent IDREF to an
              // unrendered element is a dangling reference every audit flags.
              aria-controls={listVisible ? TYPEAHEAD_LISTBOX_ID : undefined}
              aria-autocomplete="list"
              aria-activedescendant={
                listVisible && highlighted >= 0
                  ? suggestionOptionId(TYPEAHEAD_LISTBOX_ID, highlighted)
                  : undefined
              }
              autoComplete="username"
              disabled={submitting}
            />
            {listVisible ? (
              <HandleSuggestionList
                suggestions={suggestions}
                highlightedIndex={highlighted}
                listboxId={TYPEAHEAD_LISTBOX_ID}
                stale={isPlaceholderData}
                onPick={pickSuggestion}
              />
            ) : null}
          </div>
          {errorMessage ? (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage}
            </p>
          ) : null}
          <Button
            type="submit"
            className="w-full"
            disabled={handle.trim() === '' || submitting}
          >
            {submitting ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden />
                {t('login.redirecting')}
              </>
            ) : (
              t('login.continue')
            )}
          </Button>
        </form>

        {/* Any AT Protocol account can sign in above — these are just places to
            get one. External links: each host runs its own signup, and the new
            handle comes back to this same form. */}
        <div className="mt-6 border-t border-border/60 pt-5">
          <p className="text-sm font-medium">{t('login.newToNetwork')}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('login.newToNetworkBody')}
          </p>
          <div className="mt-3 flex flex-col gap-2">
            {SIGNUP_PROVIDERS.map((provider) => (
              <a
                key={provider.slug}
                href={provider.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between gap-3 rounded-lg border border-border/60 px-3 py-2 transition-colors hover:bg-accent"
                // Like 'sign in started' above: the provider is the whole
                // payload, never the viewer's handle.
                onClick={() =>
                  track('sign up started', { provider: provider.slug })
                }
              >
                <span className="min-w-0">
                  <span className="block text-sm font-medium">
                    {provider.label}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {t(provider.blurbKey)}
                  </span>
                </span>
                <ExternalLink
                  className="size-4 shrink-0 text-muted-foreground"
                  aria-hidden
                />
              </a>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
