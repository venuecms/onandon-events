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
  returnTo?: string
}

export const Route = createFileRoute('/login')({
  validateSearch: (search: Record<string, unknown>): LoginSearch => {
    const error =
      typeof search.error === 'string'
        ? isLoginErrorCode(search.error)
          ? search.error
          : 'oauth'
        : undefined
    return { error, returnTo: sanitizeReturnTo(search.returnTo) }
  },
  // Gate on a working OAuth session, not the cookie: with a dead grant the cookie
  // is still set, and redirecting would make re-authenticating impossible.
  beforeLoad: async ({ search }) => {
    // A failed probe renders the form: this is the page that repairs a session.
    if (await hasActiveSession().catch(() => false)) {
      throw redirect({ href: search.returnTo ?? '/' })
    }
  },
  component: Login,
  pendingComponent: LoginPending,
})

function LoginPending() {
  return <PanelSkeleton label="skeleton.signIn" />
}

const TYPEAHEAD_LISTBOX_ID = 'login-handle-suggestions'

// Module-level so a fresh [] per render doesn't re-fire the highlight reset.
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

  const debouncedHandle = useDebouncedValue(handle, TYPEAHEAD_DEBOUNCE_MS)
  // Reopened by typing, not by new results arriving over a dismissed list.
  const [listOpen, setListOpen] = useState(false)
  const [highlighted, setHighlighted] = useState(-1)
  const typeahead = handleTypeaheadQuery(debouncedHandle)
  const { data: suggestions = NO_SUGGESTIONS, isPlaceholderData } = useQuery({
    ...typeahead,
    enabled: typeahead.enabled === true && listOpen && !submitting,
  })
  // The current input, not the debounced term: keepPreviousData would leave the
  // old rows over a cleared field.
  const listVisible =
    listOpen && suggestions.length > 0 && normalizeHandleQuery(handle) !== null
  // New results invalidate the highlighted index.
  useEffect(() => {
    setHighlighted(-1)
  }, [suggestions])

  // Retires a stale ?error= in state: rewriting the param per keystroke would
  // re-run beforeLoad and could lose the input.
  function startFreshAttempt() {
    setFormError(null)
    setStaleSearchError(true)
  }

  // A bfcache restore via Back keeps `submitting` true, disabling the form forever.
  useEffect(() => {
    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) setSubmitting(false)
    }
    window.addEventListener('pageshow', onPageShow)
    return () => window.removeEventListener('pageshow', onPageShow)
  }, [])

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
    // Mid-IME-composition these keys drive the candidate window.
    if (keyEvent.nativeEvent.isComposing) return
    if (keyEvent.key === 'Escape') {
      // `listOpen`, not `listVisible`: an Escape during the debounce is still a dismissal.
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
        if (prev < 0) return delta === 1 ? 0 : count - 1
        return (prev + delta + count) % count
      })
      return
    }
    // Fresh results can be shorter than the list the highlight was set on.
    if (
      keyEvent.key === 'Enter' &&
      listVisible &&
      highlighted >= 0 &&
      highlighted < suggestions.length
    ) {
      keyEvent.preventDefault()
      pickSuggestion(suggestions[highlighted])
    }
  }

  async function handleSubmit(submitEvent: React.FormEvent<HTMLFormElement>) {
    submitEvent.preventDefault()
    startFreshAttempt()
    closeList()
    setSubmitting(true)
    // Before the round trip: a capture in the same tick as a full-page navigation
    // is likely to be cancelled. The handle is never sent.
    track('sign in started', {})
    try {
      // Decided here rather than in validateSearch/beforeLoad because the gate reads
      // localStorage, which a server render lacks.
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
                // The listbox preventDefaults its mousedown, so a pick never reaches this.
                closeList()
              }}
              role="combobox"
              aria-expanded={listVisible}
              // Only while the listbox exists: a dangling IDREF fails audits.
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
                // The provider is the whole payload, never the handle.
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
