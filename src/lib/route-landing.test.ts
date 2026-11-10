import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BOTTOM_NAV } from '#/lib/nav/items'

// VEN-975: For You is the landing page and the first tab in the nav. It used
// to be a tab beside All Events, reached from `/` by an SSR-only redirect that
// fired for signed-in viewers only — so a signed-out visitor landed on All
// Events, and a refresh of All Events while signed in bounced away from it.
// Both halves of that are now plain routes: `/` is For You, `/events` is the
// All Events feed and owns the filter params.
//
// Source-reading, like route-preload-reuse.test.ts: there is no DOM here, and
// what matters is which route file owns which path — a swap that renders the
// right component under the wrong path is exactly the regression to catch.
const SRC = resolve(__dirname, '..')

function read(...parts: string[]): string {
  return readFileSync(join(SRC, ...parts), 'utf8')
}

// One top-level `function <name>(…) {…}` out of a module: from its own line
// to the next top-level declaration, less the comment block that introduces
// *that* one. Bounding the assertions this tightly is the whole value of these
// checks — an unbounded search of index.tsx would pass on any mention anywhere
// in the file, and a slice that ran all the way to the next declaration would
// carry its comment, so a word written there could satisfy or break a claim
// about this function.
//
// Not "to the first `}` in column 0", which is the tempting version and wrong:
// prettier puts the `}: {` of a destructured parameter's type annotation
// there, so that cuts most components off at their own signature.
const TOP_LEVEL = /\n(?:export |function |const |let |type |interface )/

function component(source: string, name: string): string {
  const start = source.indexOf(`\nfunction ${name}(`)
  expect(start, `no top-level function ${name} in the module`).toBeGreaterThan(
    -1,
  )
  const next = TOP_LEVEL.exec(source.slice(start + 1))
  const lines = source
    .slice(start, next ? start + 1 + next.index : undefined)
    .split('\n')
  while (lines.length > 1 && !isCode(lines[lines.length - 1])) lines.pop()
  const body = lines.join('\n')
  // A rename that left the regexes matching an empty slice would make every
  // `not.toContain` below pass for the wrong reason.
  expect(body.length).toBeGreaterThan(name.length + 20)
  return body
}

// The exported variant, for the modules the shared activity-column
// machinery moved into (VEN-1037): same slicing, anchored on
// `export function` instead.
function exported(source: string, name: string): string {
  // `[(<]`, not `(`: the shared hook is generic, so its parameter list
  // opens with a type parameter bracket.
  const start = source.search(new RegExp(`\\nexport function ${name}[(<]`))
  expect(start, `no exported function ${name} in the module`).toBeGreaterThan(
    -1,
  )
  const next = TOP_LEVEL.exec(source.slice(start + 1))
  const lines = source
    .slice(start, next ? start + 1 + next.index : undefined)
    .split('\n')
  while (lines.length > 1 && !isCode(lines[lines.length - 1])) lines.pop()
  const body = lines.join('\n')
  expect(body.length).toBeGreaterThan(name.length + 20)
  return body
}

function isCode(line: string): boolean {
  const trimmed = line.trimStart()
  return (
    trimmed !== '' &&
    !trimmed.startsWith('//') &&
    !trimmed.startsWith('/*') &&
    !trimmed.startsWith('*')
  )
}

function signedOutHero(): string {
  return component(read('routes', 'index.tsx'), 'SignedOutHero')
}

// Every `not.toContain` below is only as good as this slice, so it gets its
// own check — the same reason route-preload-reuse.test.ts tests its import
// stripper.
describe('the component slice the checks below are bounded by', () => {
  const module = [
    // A real module has imports above the first declaration, and the slice
    // anchors on the newline before it.
    "import { x } from 'y'",
    '',
    'function Wanted({',
    '  payload,',
    '}: {',
    '  payload: string',
    '}) {',
    '  return payload',
    '}',
    '',
    '// A comment about the next one, mentioning forbidden.',
    'function Other() {',
    '  return null',
    '}',
  ].join('\n')

  it('keeps the whole declaration, signature and body', () => {
    const slice = component(module, 'Wanted')
    // `}: {` sits in column 0 after prettier, so a slice that stopped at the
    // first top-level `}` would end here, before the body it is asked about.
    expect(slice).toContain('payload: string')
    expect(slice).toContain('return payload')
  })

  it('stops before the next declaration and the comment introducing it', () => {
    const slice = component(module, 'Wanted')
    expect(slice).not.toContain('forbidden')
    expect(slice).not.toContain('Other')
  })
})

describe('the landing page', () => {
  it('is For You, served at "/" for every viewer', () => {
    const source = read('routes', 'index.tsx')
    expect(source).toContain("createFileRoute('/')")
    // The payload, through the query cache the hover already filled — the
    // route-level rule in route-preload-reuse.test.ts covers the how; this is
    // about it being *this* payload, so the landing page is the personal feed
    // and not the index feed under a new name.
    expect(source).toContain('forYouQuery(')
    // No cookie-gated bounce left: the decision does not depend on who is
    // looking, and the signed-out hero is part of the page.
    expect(source).not.toContain('hasSessionCookie')
    // And a boundary of its own: there is none above this route, so a failed
    // round trip on the front door would otherwise be the router's raw error
    // box. The All Events feed took its own with it to /events.
    expect(source).toMatch(/^\s*errorComponent:/m)
  })

  it('forwards a filtered "/" to All Events only for a signed-out viewer', () => {
    const source = read('routes', 'index.tsx')
    expect(source).toContain('carriesFilterParams(')
    // In beforeLoad, where the viewer is known since the session moved into
    // the root route's context (VEN-1047 follow-up): a signed-in viewer keeps
    // the URL and gets their own feed filtered. The search goes over whole —
    // params that aren't filters (`?utm_source=`) included — minus the
    // location, which the same hop drops (VEN-1085).
    expect(source).toMatch(
      /user === null && askedForAFeed[\s\S]*?throw redirect\(\{\s*to: '\/events',\s*search: scrubbed \?\? location\.search,\s*replace: true,\s*\}\)/,
    )
    // `replace` for the same reason the scrub redirect uses it: this URL
    // always forwards, so a history entry for it is one Back away from
    // bouncing forward again — and when the forward is carrying a scrub, the
    // entry left behind is one with the coordinates still on it.
    expect(source.match(/throw redirect\(/g)?.length).toBe(
      source.match(/replace: true/g)?.length,
    )
    // A legacy link whose only filter was the location asked for a feed too,
    // even though its coordinates do not survive the hop (VEN-1085) — the
    // signed-out `/` is a hero with no list of events on it.
    expect(source).toContain(
      'scrubbed !== null || carriesFilterParams(location.search)',
    )
  })

  it('reads the persisted location without putting it in the URL', () => {
    // VEN-1085. This route used to *restore* the stored location by
    // redirecting to it, which is how one viewer's coordinates ended up in
    // every link they shared. The filters are merged instead — in beforeLoad
    // there is only the scrub, which takes a legacy link's coordinates off
    // the address bar.
    const source = read('routes', 'index.tsx')
    expect(source).toMatch(/^\s*beforeLoad:/m)
    expect(source).toContain('scrubbedSearch(location.search)')
    expect(source).not.toContain('restoreStoredLocation')
    // Primed under the located filters, so the first document streams the
    // feed the component will suspend on rather than an unlocated one it
    // re-reads after hydration.
    expect(source).toContain('withStoredLocation(deps, readStoredLocation())')
    // And the control that writes the location navigates with none of it:
    // the restore effect it used to carry is gone, and so is the patch.
    expect(read('components', 'city-filter.tsx')).not.toContain(
      'storedLocationPatch',
    )
  })

  it('takes the coordinates off even when the session read fails', () => {
    // This route is the one that cannot scrub before awaiting the viewer, the
    // way /events and /map do: *where* a located legacy link goes depends on
    // whether anyone is signed in, and the whole point of reading it as a
    // value first is that the location comes off in that same hop. Which
    // leaves one path out of beforeLoad that never reaches either redirect —
    // a rejected session read — and it renders the error component on the URL
    // as it arrived, coordinates and all. So the scrub is also what the
    // failure does on its way past.
    const source = read('routes', 'index.tsx')
    // To All Events, not to a scrubbed `/`: the coordinates are the only
    // thing a location-only legacy link has to say it wanted a *list*, so
    // stripping them and staying would strand the retry on the hero — the
    // same link lands on the feed whenever the session read works. All
    // Events answers it whoever is looking, and is the one feed route that
    // never awaits the session.
    expect(source).toMatch(
      /context\.userPromise\.catch\([\s\S]*?throw redirect\(\{ to: '\/events', search: scrubbed, replace: true \}\)/,
    )
    // And it rethrows, so a failure on an already-clean URL is still a
    // failure rather than a redirect to itself.
    expect(source).toMatch(
      /catch\([\s\S]*?if \(scrubbed === null\) throw error/,
    )
  })

  it('resolves the session once, in root context, for every route to read', () => {
    // The loaders that need the viewer used to chain on parentMatchPromise —
    // session restore serialized in front of every feed read. The root
    // beforeLoad resolves it through the query cache (staleTime Infinity, so
    // one read per document and none per client navigation) and the loaders
    // read context.user synchronously.
    const root = read('routes', '__root.tsx')
    expect(root).toMatch(/^\s*beforeLoad:/m)
    expect(root).toContain('sessionQuery')
    for (const name of ['index.tsx', 'map.tsx', 'saved.tsx', 'activity.tsx']) {
      const source = read('routes', name)
      expect(
        source,
        `${name} still chains on parentMatchPromise`,
      ).not.toContain('parentMatchPromise')
      // Awaited in the route's own beforeLoad, not in root's: a parent
      // beforeLoad completes before every child loader, so an await there
      // would serialize the session read in front of routes (/events, the
      // event page) that never ask for the viewer.
      expect(source).toContain('context.userPromise')
    }
    // The exact unawaited shape, not a prose-sensitive not-match: the read is
    // handed out as a promise, never awaited where it would hold every loader.
    expect(read('routes', '__root.tsx')).toContain(
      'userPromise: context.queryClient.ensureQueryData(sessionQuery())',
    )
  })

  it("keeps the For You filter bar outside the feed's suspense boundary", () => {
    const body = component(read('routes', 'index.tsx'), 'SignedInForYou')
    expect(body.indexOf('<EventFilters')).toBeGreaterThan(-1)
    expect(body.indexOf('<EventFilters')).toBeLessThan(
      body.indexOf('<Suspense'),
    )
  })

  it('keeps the first-run onboarding entry on the page a new visitor lands on', () => {
    // The nudge is the only route into /welcome, and it used to sit on `/`
    // because `/` was All Events. The signed-out half of For You is its own
    // hero, so it needs its own copy — without one, the viewers onboarding is
    // for would never see it.
    //
    // Bounded to the hero on purpose: the signed-in feed renders its own nudge
    // further down, so an unbounded search would pass with the hero carrying
    // nothing.
    expect(signedOutHero()).toContain('<WelcomeNudge />')
  })

  // VEN-1064: the nudge was the whole of the first run — a dismissible card
  // over a feed that could not yet be about the viewer. A visitor with nothing
  // set up now gets the setup screen itself, and both halves of the page have
  // to ask, because each learns the answer from somewhere else: signed out it
  // is localStorage alone, signed in it is the payload's follow list and the
  // account's picks beside it.
  //
  // VEN-1087 gave it a second destination, for the viewer the first rule had
  // nowhere to send: signed out and already through onboarding, so neither the
  // setup screen nor a feed is theirs. Which answer each of the two halves can
  // reach is the thing worth holding here — the destinations themselves are
  // landingRedirect's, and first-run.test.ts owns them.
  describe('the landing gate', () => {
    it('is asked on both halves of the page', () => {
      const source = read('routes', 'index.tsx')
      expect(component(source, 'SignedOutLanding')).toContain(
        'useLandingRedirect({ signedIn: false })',
      )
      const columns = component(source, 'SignedInColumns')
      expect(columns).toContain('useLandingRedirect({')
      // Off the unfiltered payload — the viewer's own setup is a property of
      // their feed, not of the search they ran over it.
      expect(columns).toContain('followedDids: data.feed.followedDids')
      expect(columns).toContain('prefs: data.prefs')
    })

    it('is switched off wherever the answer would be a guess', () => {
      // A degraded payload carries no follow list, so "follows nobody" would
      // be the read's failure and not the viewer's state; a payload that came
      // back signed-out is somebody else's (see forYouQuery); and filters in
      // force already say what the viewer came for, so a shared link has to
      // land on what it points at rather than on onboarding.
      expect(
        component(read('routes', 'index.tsx'), 'SignedInColumns'),
      ).toContain(
        'enabled: !signedOut && !data.feed.degraded && !hasActiveFilters(search)',
      )
    })

    it('leaves the nudge in place for viewers the gate lets through', () => {
      // Since VEN-1087 the signed-out viewers the gate lets through are one
      // group: part-way through setup — picks written by /welcome as they
      // were made, and the screen left through a pack's venue link rather
      // than through the button that sets the flag. The nudge is their way
      // back in, and the only route there is, so a gate that bounced every
      // signed-out visitor (which is the tempting reading of "For You does
      // nothing for them") would make onboarding unreachable for exactly the
      // people it is for.
      expect(read('components', 'onboarding.tsx')).toContain('isOnboarded()')
      expect(signedOutHero()).toContain('<WelcomeNudge />')
    })
  })

  // VEN-978: the signed-out document must not be behind the For You payload.
  // Before this, `/`'s loader awaited the heaviest read in the app and the
  // markup rendered none of it — the hero needs no payload, and the activity
  // column beside it is `hidden lg:block` *and* gated on a preference read
  // after mount, so the aside shipped empty however long the loader waited.
  // (The payload itself did ship, dehydrated into the stream; what the skip
  // trades is spelled out on the loader.)
  //
  // Source-reading because the fix is structural: what has to hold is that no
  // suspending read sits between an anonymous request and the hero. The first
  // three checks are the ways that could creep back — a loader that fetches
  // unconditionally, a component that suspends before the branch, a hero that
  // reads the payload after all — and the rest hold the column that took the
  // read over to its end of the bargain.
  describe('for a signed-out visitor', () => {
    it('skips the payload in the loader when there is no viewer', () => {
      const source = read('routes', 'index.tsx')
      const loader = source.slice(
        source.indexOf('loader: ('),
        source.indexOf('component: ForYou'),
      )
      // Still primed for a signed-in viewer, through the cache the hover
      // filled (route-preload-reuse.test.ts owns that rule) — the skip is the
      // null-viewer case only. prefetch rather than fetch since VEN-996,
      // which stopped the loader awaiting it at all; that is a separate rule
      // and route-streaming.test.ts owns it.
      expect(loader).toContain('context.queryClient.prefetchQuery(forYouQuery(')
      expect(loader).toMatch(/if \(viewerDid === null\) return\b/)
    })

    it('renders the hero from a component that never suspends', () => {
      // The reason a loader-only skip was not enough: ForYou() used to call
      // useSuspenseQuery unconditionally, so dropping the await would have
      // moved the suspend into render and left the read on the SSR path.
      const source = read('routes', 'index.tsx')
      const dispatch = component(source, 'ForYou')
      expect(dispatch).toContain('<SignedOutLanding />')
      expect(dispatch).not.toContain('useSuspenseQuery')

      // And the page it dispatches to, plus the hero inside it.
      for (const name of ['SignedOutLanding', 'SignedOutHero']) {
        expect(component(source, name)).not.toContain('useSuspenseQuery')
      }
      // Exactly one suspending read left in the file, and it is on the
      // signed-in half: SignedInForYou is the boundary and SignedInColumns is
      // what suspends inside it (VEN-996 — the loader no longer awaits the
      // read, so this *is* where the signed-in document waits now).
      expect(component(source, 'SignedInForYou')).not.toContain(
        'useSuspenseQuery',
      )
      expect(component(source, 'SignedInColumns')).toContain(
        'useSuspenseQuery(',
      )
      expect(source.match(/useSuspenseQuery\(/g)).toHaveLength(1)
    })

    it('puts the signed-in read behind a boundary, not in front of the page', () => {
      // The other half of the VEN-978 bargain since VEN-996: the signed-out
      // visitor never asks for a payload, and the signed-in one no longer
      // waits for theirs before anything paints. If the suspending read ever
      // climbs back out of its boundary, the signed-in landing page is a
      // blank document again for the length of the heaviest read in the app.
      const source = read('routes', 'index.tsx')
      const boundary = component(source, 'SignedInForYou')
      expect(boundary).toMatch(/<Suspense fallback={<ForYouSkeleton[^>]*\/>}>/)
      expect(boundary).toContain('<SignedInColumns')
    })

    it('paints a hero that asks for no payload at all', () => {
      // If the hero ever reads the feed, the signed-out document needs the
      // round trip back and every check above is decoration.
      const hero = signedOutHero()
      expect(hero).not.toContain('Query(')
      expect(hero).not.toContain('payload')
    })

    it('leaves the activity column beside it to fetch itself', () => {
      // The column is the only thing on the signed-out page that wants a
      // payload, and an ActivityPayload is all of it. Through activityQuery
      // rather than forYouQuery because signed out the two reads answer the
      // same thing — fetchForYou's feed half is empty by construction — so
      // the entry keyed `activity` is the honest name for what is in it.
      const column = component(
        read('routes', 'index.tsx'),
        'PublicActivityColumn',
      )
      expect(column).toContain('activityQuery(null)')
      // The gates moved into the shared hook with the event page's account
      // column (VEN-1037); asserted there, so both consumers keep them.
      expect(column).toContain('useActivityColumn(')
      const hook = exported(
        read('lib', 'activity', 'use-activity-column.ts'),
        'useActivityColumn',
      )
      // Gated, not merely deferred: an ungated client fetch would re-pay the
      // SSR waste on a phone, where CSS never paints the column.
      expect(hook).toContain('shouldFetchActivityColumn(')
      expect(hook).toContain('enabled: wanted')
      // Where the breakpoint can't be observed, assume it matches: the gate
      // treats a null viewport as "not yet", so a column CSS is painting
      // would otherwise sit empty for the whole visit.
      expect(hook).toContain('useMediaQuery(ACTIVITY_COLUMN_MEDIA, true)')
      // Latched, so the gate arms at most once on the viewport: `enabled`
      // going false→true refetches a stale entry, a degraded payload is stale
      // on arrival, and dragging a window across the breakpoint flips it on
      // every crossing — which would re-pay the heaviest read in the app,
      // uncapped.
      expect(hook).toContain('useOnceOnScreen(onScreen)')
      const latch = exported(
        read('lib', 'use-once-on-screen.ts'),
        'useOnceOnScreen',
      )
      expect(latch).toContain('everOnScreen')
      // Null still has to survive it, or the gate reads "not yet" as "no".
      expect(latch).toContain('onScreen === null ? null :')
    })

    it('announces the wait from a region that outlives the text', () => {
      // A live region inserted together with its own content announces
      // nothing, and everything inside the aside is mounted or unmounted by
      // the states it would be reporting on — so it has to sit above them.
      const aside = exported(
        read('components', 'activity-column.tsx'),
        'ActivityAside',
      )
      const region = aside.slice(aside.indexOf('role="status"'))
      expect(region).toContain('aria-live="polite"')
      expect(region).toContain('className="sr-only"')
      // And it reports outcomes, not just the wait: clearing a polite region
      // announces nothing, so "Loading activity…" → '' would leave a reader
      // never told how it went. activityColumnStatus owns the wording.
      expect(region).toContain('{status}')
      // Supplied by the self-fetching columns only, through the shared hook.
      // The signed-in one arrives with its payload already awaited, so there
      // is no wait to report, and announcing the item count on every
      // landing-page load would be noise.
      expect(
        component(read('routes', 'index.tsx'), 'ActivityColumn'),
      ).not.toContain('status=')
      // Off the resolved payload, not the raw `data`: the degrade the hook
      // builds for a failed round trip is the only place that failure *is* a
      // payload, so announcing from `data` would go "Loading activity…" → ''
      // — which announces nothing — while the visible panel swapped silently.
      const hook = exported(
        read('lib', 'activity', 'use-activity-column.ts'),
        'useActivityColumn',
      )
      expect(hook).toContain(
        "const status = waited ? activityColumnStatus(reading, payload) : ''",
      )
      // And only after a wait, so a return visit inside the 30s staleTime
      // paints from cache without narrating an item count nobody waited for.
      // Off the read rather than off what the column draws (VEN-1076): the
      // viewport is unknown on every first render, so announcing from that
      // would open every visit with "Loading activity…".
      expect(hook).toContain('const waited = useEverTrue(reading)')
      // Above the swapping content, not inside it.
      expect(aside.indexOf('role="status"')).toBeLessThan(
        aside.indexOf('{content}'),
      )
    })

    it('says so when the column its own read fails', () => {
      // Signed in a rejected round trip rejects the loader and ForYouError
      // owns it. Here there is no loader to reject, and refetchOnWindowFocus
      // is off — so without this the column is silently blank for the visit.
      const hook = exported(
        read('lib', 'activity', 'use-activity-column.ts'),
        'useActivityColumn',
      )
      expect(hook).toContain('degradedActivity(')
      // Only with nothing to show: query-core keeps the last data through an
      // error and still reports status 'error', so on isError alone a failed
      // *background* re-read would replace a column the viewer is reading.
      expect(hook).toContain('settledEmpty && isError')
      // 'idle' rather than !isFetching, which is false for a read query-core
      // has parked at 'paused' — offline, or a retry whose backoff elapsed
      // unfocused — where something is still owed.
      expect(hook).toMatch(/const settledEmpty =[\s\S]*?fetchStatus === 'idle'/)
    })

    it('keeps the column answering while it waits on its own read', () => {
      // The payload is the heaviest read in the app and no longer on the SSR
      // path, so the first paint of the aside is a wait — one the column has
      // to say something about rather than sitting blank.
      // "Meant to have a payload, hasn't got one, hasn't finished trying" —
      // not `isFetching`, which is false for a read query-core has parked at
      // 'paused', and would fall straight through to painting nothing at all.
      expect(
        exported(
          read('lib', 'activity', 'use-activity-column.ts'),
          'useActivityColumn',
        ),
      ).toContain(
        'const reading = wanted && data === undefined && !settledEmpty',
      )
      // Rendered by ActivityFeed, not re-built in the column: the header has
      // to be the same markup in every state or the reveal reflows.
      const aside = exported(
        read('components', 'activity-column.tsx'),
        'ActivityAside',
      )
      expect(aside).toContain('pending={payload === undefined}')
      expect(aside).not.toContain('<h2')
      expect(read('components', 'activity-feed.tsx')).toContain(
        'pending = false',
      )
    })

    it('draws the stand-in before the viewport is known, like the rail does', () => {
      // matchMedia is read in an effect, so the gate is null for the SSR pass
      // and the render the page hydrates through — and ForYouSkeleton now
      // reserves this track, so a column that drew nothing there would blank
      // for a painted frame between the page's stand-in and its own. Drawing
      // starts no read, which is all the gate is for.
      expect(
        exported(
          read('lib', 'activity', 'use-activity-column.ts'),
          'useActivityColumn',
        ),
      ).toContain('const pending = reading || screened === null')
    })

    it('draws the shape of the activity cards it is waiting for', () => {
      // VEN-1076: the wait was the words "Loading activity…" under the
      // heading, where every other waiting surface in the app draws the
      // silhouette of what is coming — and this one waits on the heaviest
      // read there is. The bars live in skeletons.tsx with the rest, so the
      // column and the standalone /activity tab cannot disagree about what a
      // waiting activity feed looks like.
      const feed = read('components', 'activity-feed.tsx')
      expect(feed).toContain('ActivityItemsSkeleton')
      expect(feed).not.toContain('Loading activity…')
    })
  })

  // The third track (VEN-1032), which waits on two reads of its own behind
  // DISCOVERY_RAIL_MEDIA — so like the activity column beside it, its first
  // paint on every page that draws it is a wait. Until VEN-1076 that wait was
  // an empty column and the panels appeared from nowhere.
  describe('the discovery rail', () => {
    const rail = () => read('components', 'discovery-rail.tsx')

    it('draws each panel it is waiting for', () => {
      expect(rail()).toContain('FollowSuggestionsSkeleton')
      expect(rail()).toContain('TopicCloudSkeleton')
    })

    it('waits per panel, so one read landing does not hold the other back', () => {
      // Two queries, and the chip cloud is answered by the feed payload
      // outright for a signed-in viewer — so a single "either is missing"
      // gate would hold a panel that has nothing left to wait for.
      const source = rail()
      expect(source).toMatch(
        /const suggestionsPending =\s*\n\s*candidates === undefined/,
      )
      expect(source).toMatch(/const topicsPending =\s*\n\s*!topics/)
    })

    it('stands in only for an entry with nothing in it', () => {
      // Not for an unfinished read, and not for an empty *panel* — both are
      // different questions with worse answers. refetchOnReconnect is on, so
      // a re-read runs with the entry in hand: gated on the fetch it would
      // take a panel the viewer is reading away, and gated on the panel it
      // would put a placeholder into a rail that had correctly resolved to no
      // rail at all. The entry is also keyed by viewer, so a sign-out that
      // re-runs the loaders without unmounting is stood in for rather than
      // blanking the column.
      const source = rail()
      for (const [flag, empty] of [
        ['suggestionsPending', 'candidates === undefined'],
        ['topicsPending', 'data === undefined'],
      ]) {
        const assigned = source.slice(source.indexOf(`const ${flag} =`))
        expect(assigned.indexOf(empty), flag).toBeGreaterThan(-1)
        expect(assigned.indexOf(empty), flag).toBeLessThan(
          assigned.indexOf('Fetch !== '),
        )
      }
      // And nothing latched across the mount: a latch outlives the query key
      // it was about, so a viewer change under a live component would leave
      // the rail blank instead of stood in for.
      expect(source).not.toContain('useEverTrue')
    })

    it('reads fetchStatus, so a failed read falls through to no rail at all', () => {
      // The rail reports no failure by design: a rail that cannot be loaded
      // renders as no rail. Which makes `data === undefined` on its own a
      // placeholder that never resolves — a read that failed outright parks
      // at 'idle' with nothing in the entry. 'paused' still counts as
      // waiting, for the reason useActivityColumn reads the same field.
      const source = rail()
      expect(source).toMatch(/suggestionsFetch !== 'idle'/)
      expect(source).toMatch(/topicsFetch !== 'idle'/)
    })

    it('counts an unknown viewport as waiting, where the fetch gate does not', () => {
      // matchMedia is read in an effect, so the gate is null for the SSR pass
      // and for the render the page hydrates through. A stand-in that waited
      // for it would blank for a painted frame between ForYouSkeleton's
      // version of this track and the rail's own — and painting it early
      // starts no fetch, which is all the gate is there to stop.
      const source = rail()
      expect(source).toContain('const waitingOnViewport = screened === null')
      // Behind the payload being missing, though, and not OR'd in front of
      // it: an entry inside the query's window is in hand on the first render
      // whether or not the observer is enabled, so leading with the wait
      // would hide a panel that is ready — on every return to `/` inside that
      // window, and on the second rail of a `/` → event-page navigation.
      for (const [flag, empty] of [
        ['suggestionsPending', 'candidates === undefined'],
        ['topicsPending', 'data === undefined'],
      ]) {
        const assigned = source.slice(source.indexOf(`const ${flag} =`))
        expect(assigned.indexOf(empty), flag).toBeLessThan(
          assigned.indexOf('waitingOnViewport'),
        )
      }
    })

    it('still paints nothing when there is nothing to wait for', () => {
      // Below xl, and for a viewer the reads have answered with no rows and
      // no tags: the aside is `hidden xl:flex`, and a rail that returned
      // markup for an empty payload would be a heading over nothing.
      expect(rail()).toContain(
        'if (suggestionsPanel === null && topicCloud === null) return null',
      )
    })
  })

  it('leaves All Events a route of its own, so it survives a refresh', () => {
    // The whole reason it is not a redirect target off `/`: a bookmark, a
    // reload, or a shared URL has to land back on the filtered feed.
    const source = read('routes', 'events.index.tsx')
    expect(source).toContain("createFileRoute('/events/')")
    // On toUrlFilters since VEN-1085: a URL may carry what the viewer
    // searched for, never where they were.
    expect(source).toContain('validateSearch: toUrlFilters')
    expect(source).toContain('eventsInfiniteQuery(')
  })

  it('keeps /feed resolving, for the links and returnTo values already out there', () => {
    const source = read('routes', 'feed.tsx')
    expect(source).toMatch(/redirect\(\{\s*to: '\/'/)
  })
})

describe('the header nav', () => {
  // Order and membership moved into the model both rows read (VEN-990), and
  // nav/items.test.ts owns those claims. What source-reading is still good for
  // is that each row actually renders *from* the model — a row that went back
  // to hand-written links would pass every assertion over there while drifting
  // from the other row.
  it('is rendered from the shared nav model', () => {
    expect(read('components', 'site-header.tsx')).toContain('HEADER_NAV.map(')
    expect(read('components', 'mobile-nav.tsx')).toContain('BOTTOM_NAV.map(')
  })

  it('hands both model flags to every row it renders', () => {
    // A derived `carriesSearch` only buys anything if the row passes it on:
    // a dropped prop resets the filters on every All Events↔Map switch and
    // breaks nothing a type or a unit test can see. Same for the derived
    // activeOptions, without which a filtered listing lights no tab at all.
    for (const file of ['site-header.tsx', 'mobile-nav.tsx']) {
      const source = read('components', file)
      expect(source).toContain('search={tabSearch(item)')
      expect(source).toContain('activeOptions={item.activeOptions}')
    }
  })

  it('has no placeholder tabs left in it', () => {
    // Saved was a muted `<span title="Coming soon">` rendered from a list
    // beside the model — unreachable, and invisible to every assertion in
    // nav/items.test.ts. VEN-1000 gave it a route, so the escape hatch for
    // "a tab that isn't a link yet" goes with it: the next one would be added
    // the same way and nothing would catch it.
    const source = read('components', 'site-header.tsx')
    expect(source).not.toContain('UPCOMING_TABS')
    expect(source).not.toContain('Coming soon')
  })

  it('still sends the bottom nav and the search alias to the filtered feed', () => {
    // Two paths that used to point at `/` for the All Events feed; pointing
    // them at For You would strand the filters each one carries. The bottom
    // nav's Events tab became Search when For You took the first slot
    // (VEN-990), but it is still the phone's way to the listing and still
    // goes there directly — and /search stays an alias for the geo/search
    // links already out there.
    expect(BOTTOM_NAV.map((item) => item.to)).toContain('/events')
    expect(read('routes', 'search.tsx')).toMatch(
      /redirect\(\{\s*to: '\/events'/,
    )
  })
})
