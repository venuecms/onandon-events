import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BOTTOM_NAV } from '#/lib/nav/items'

const SRC = resolve(__dirname, '..')

function read(...parts: string[]): string {
  return readFileSync(join(SRC, ...parts), 'utf8')
}

// To the next top-level declaration, not the first column-0 `}`: prettier puts
// a destructured parameter's `}: {` there.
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
  // An empty slice would make every `not.toContain` pass for the wrong reason.
  expect(body.length).toBeGreaterThan(name.length + 20)
  return body
}
function exported(source: string, name: string): string {
  // `[(<]`: the shared hook is generic.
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

describe('the component slice the checks below are bounded by', () => {
  const module = [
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
    expect(source).toContain('forYouQuery(')
    expect(source).not.toContain('hasSessionCookie')
    expect(source).toMatch(/^\s*errorComponent:/m)
  })

  it('forwards a filtered "/" to All Events only for a signed-out viewer', () => {
    const source = read('routes', 'index.tsx')
    expect(source).toContain('carriesFilterParams(')
    expect(source).toMatch(
      /user === null && askedForAFeed[\s\S]*?throw redirect\(\{\s*to: '\/events',\s*search: scrubbed \?\? location\.search,\s*replace: true,\s*\}\)/,
    )
    expect(source.match(/throw redirect\(/g)?.length).toBe(
      source.match(/replace: true/g)?.length,
    )
    expect(source).toContain(
      'scrubbed !== null || carriesFilterParams(location.search)',
    )
  })

  it('reads the persisted location without putting it in the URL', () => {
    const source = read('routes', 'index.tsx')
    expect(source).toMatch(/^\s*beforeLoad:/m)
    expect(source).toContain('scrubbedSearch(location.search)')
    expect(source).not.toContain('restoreStoredLocation')
    expect(source).toContain('withStoredLocation(deps, readStoredLocation())')
    expect(read('components', 'city-filter.tsx')).not.toContain(
      'storedLocationPatch',
    )
  })

  it('takes the coordinates off even when the session read fails', () => {
    const source = read('routes', 'index.tsx')
    expect(source).toMatch(
      /context\.userPromise\.catch\([\s\S]*?throw redirect\(\{ to: '\/events', search: scrubbed, replace: true \}\)/,
    )
    expect(source).toMatch(
      /catch\([\s\S]*?if \(scrubbed === null\) throw error/,
    )
  })

  it('resolves the session once, in root context, for every route to read', () => {
    const root = read('routes', '__root.tsx')
    expect(root).toMatch(/^\s*beforeLoad:/m)
    expect(root).toContain('sessionQuery')
    for (const name of ['index.tsx', 'map.tsx', 'saved.tsx', 'activity.tsx']) {
      const source = read('routes', name)
      expect(
        source,
        `${name} still chains on parentMatchPromise`,
      ).not.toContain('parentMatchPromise')
      expect(source).toContain('context.userPromise')
    }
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
    expect(signedOutHero()).toContain('<WelcomeNudge />')
  })

  it('offers sign-in without a destination of its own', () => {
    const hero = signedOutHero()
    expect(hero).toContain('<Link to="/login">')
    expect(hero.match(/<Link to="\/login"/g)).toHaveLength(1)
  })

  describe('the landing gate', () => {
    it('is asked on the signed-out half only', () => {
      const source = read('routes', 'index.tsx')
      expect(component(source, 'SignedOutLanding')).toContain(
        'useLandingRedirect()',
      )
      expect(component(source, 'SignedInColumns')).not.toContain(
        'useLandingRedirect',
      )
      expect(source.match(/useLandingRedirect\(/g)).toHaveLength(1)
    })

    it('says what the empty feed is missing instead of bouncing them', () => {
      const columns = component(read('routes', 'index.tsx'), 'SignedInColumns')
      expect(columns).toMatch(
        /const needsFollows =\s+data\.feed\.signedIn &&\s+!data\.feed\.degraded &&\s+data\.feed\.followedDids\.length === 0 &&\s+!hasSearchFilters\(search\)/,
      )
      expect(columns).toContain(
        'needsFollows={needsFollows && data.feed.items.length === 0}',
      )
      expect(read('components', 'onboarding.tsx')).toContain(
        'export function FollowNothingNote',
      )
    })

    it('does not read a stored location as a search the note defers to', () => {
      const columns = component(read('routes', 'index.tsx'), 'SignedInColumns')
      expect(columns).toContain('!hasSearchFilters(search)')
      expect(columns).not.toMatch(/needsFollows =[\s\S]*?!hasActiveFilters/)
    })

    it('puts the follow panel ahead of the filtered one', () => {
      const feed = component(read('routes', 'index.tsx'), 'YourFeed')
      const follow = feed.indexOf('needsFollows ? (')
      const filtered = feed.indexOf(': filtered ? (')
      expect(follow).toBeGreaterThan(-1)
      expect(filtered).toBeGreaterThan(-1)
      expect(follow).toBeLessThan(filtered)
    })

    it('leaves the nudge in place for viewers the gate lets through', () => {
      expect(read('components', 'onboarding.tsx')).toContain('isOnboarded()')
      expect(signedOutHero()).toContain('<WelcomeNudge />')
    })
  })

  describe('for a signed-out visitor', () => {
    it('skips the payload in the loader when there is no viewer', () => {
      const source = read('routes', 'index.tsx')
      const loader = source.slice(
        source.indexOf('loader: ('),
        source.indexOf('component: ForYou'),
      )
      expect(loader).toContain('context.queryClient.prefetchQuery(forYouQuery(')
      expect(loader).toMatch(/if \(viewerDid === null\) return\b/)
    })

    it('renders the hero from a component that never suspends', () => {
      const source = read('routes', 'index.tsx')
      const dispatch = component(source, 'ForYou')
      expect(dispatch).toContain('<SignedOutLanding />')
      expect(dispatch).not.toContain('useSuspenseQuery')

      for (const name of ['SignedOutLanding', 'SignedOutHero']) {
        expect(component(source, name)).not.toContain('useSuspenseQuery')
      }
      expect(component(source, 'SignedInForYou')).not.toContain(
        'useSuspenseQuery',
      )
      expect(component(source, 'SignedInColumns')).toContain(
        'useSuspenseQuery(',
      )
      expect(source.match(/useSuspenseQuery\(/g)).toHaveLength(1)
    })

    it('puts the signed-in read behind a boundary, not in front of the page', () => {
      const source = read('routes', 'index.tsx')
      const boundary = component(source, 'SignedInForYou')
      expect(boundary).toMatch(/<Suspense fallback={<ForYouSkeleton[^>]*\/>}>/)
      expect(boundary).toContain('<SignedInColumns')
    })

    it('paints a hero that asks for no payload at all', () => {
      const hero = signedOutHero()
      expect(hero).not.toContain('Query(')
      expect(hero).not.toContain('payload')
    })

    it('leaves the activity column beside it to fetch itself', () => {
      const column = component(
        read('routes', 'index.tsx'),
        'PublicActivityColumn',
      )
      expect(column).toContain('activityQuery(null)')
      expect(column).toContain('useActivityColumn(')
      const hook = exported(
        read('lib', 'activity', 'use-activity-column.ts'),
        'useActivityColumn',
      )
      expect(hook).toContain('shouldFetchActivityColumn(')
      expect(hook).toContain('enabled: wanted')
      expect(hook).toContain('useMediaQuery(ACTIVITY_COLUMN_MEDIA, true)')
      expect(hook).toContain('useOnceOnScreen(onScreen)')
      const latch = exported(
        read('lib', 'use-once-on-screen.ts'),
        'useOnceOnScreen',
      )
      expect(latch).toContain('everOnScreen')
      expect(latch).toContain('onScreen === null ? null :')
    })

    it('announces the wait from a region that outlives the text', () => {
      const aside = exported(
        read('components', 'activity-column.tsx'),
        'ActivityAside',
      )
      const region = aside.slice(aside.indexOf('role="status"'))
      expect(region).toContain('aria-live="polite"')
      expect(region).toContain('className="sr-only"')
      expect(region).toContain('{status}')
      expect(
        component(read('routes', 'index.tsx'), 'ActivityColumn'),
      ).not.toContain('status=')
      const hook = exported(
        read('lib', 'activity', 'use-activity-column.ts'),
        'useActivityColumn',
      )
      expect(hook).toContain(
        "const status = waited ? activityColumnStatus(t, reading, payload) : ''",
      )
      expect(hook).toContain('const waited = useEverTrue(reading)')
      expect(aside.indexOf('role="status"')).toBeLessThan(
        aside.indexOf('{content}'),
      )
    })

    it('says so when the column its own read fails', () => {
      const hook = exported(
        read('lib', 'activity', 'use-activity-column.ts'),
        'useActivityColumn',
      )
      expect(hook).toContain('degradedActivity(')
      expect(hook).toContain('settledEmpty && isError')
      expect(hook).toMatch(/const settledEmpty =[\s\S]*?fetchStatus === 'idle'/)
    })

    it('keeps the column answering while it waits on its own read', () => {
      expect(
        exported(
          read('lib', 'activity', 'use-activity-column.ts'),
          'useActivityColumn',
        ),
      ).toContain(
        'const reading = wanted && data === undefined && !settledEmpty',
      )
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
      expect(
        exported(
          read('lib', 'activity', 'use-activity-column.ts'),
          'useActivityColumn',
        ),
      ).toContain('const pending = reading || screened === null')
    })

    it('draws the shape of the activity cards it is waiting for', () => {
      const feed = read('components', 'activity-feed.tsx')
      expect(feed).toContain('ActivityItemsSkeleton')
      expect(feed).not.toContain('Loading activity…')
    })
  })

  describe('the Images setting', () => {
    it('is read by the feed, not drawn on it', () => {
      const feed = component(read('routes', 'index.tsx'), 'YourFeed')
      expect(feed).toContain('useFeedView()')
      expect(feed).toContain('<CalendarExport')
      expect(read('routes', 'index.tsx')).not.toContain('<FeedViewSwitch')
    })

    it('draws both halves of the feed in the shape that is picked', () => {
      const source = read('routes', 'index.tsx')
      expect(component(source, 'YourFeed')).toContain('<FeedBody')
      expect(component(source, 'EarlierSections')).toContain('<FeedBody')
      expect(component(source, 'EarlierFeed')).toContain('view={view}')
      expect(
        source.match(
          /headingAside={sections\.length > 0 \? undefined : feedAside}/g,
        ),
      ).toHaveLength(2)
    })

    it('reaches the signed-out feed too', () => {
      const source = read('routes', 'index.tsx')
      expect(source).not.toContain('<EventSections')
      expect(component(source, 'PublicFeedColumn')).toContain('<FeedBody')
      expect(component(source, 'PublicFeedColumn')).toContain('useFeedView()')
    })

    it('reaches every other surface that draws covers', () => {
      for (const route of [
        'events.index.tsx',
        'venues.$did.tsx',
        'saved.tsx',
      ]) {
        const source = read('routes', route)
        expect(source, route).toContain('useFeedView()')
        expect(source, route).toContain('<FeedBody')
        expect(source, route).not.toContain('<EventSections')
      }
      const detail = read('routes', 'events.$did.$rkey.tsx')
      expect(detail).toContain('useFeedView()')
      expect(detail).toContain('<EventAgenda')
    })

    it('decides the shape on the server, not after hydration', () => {
      const stored = read('lib', 'curation', 'stored-feed-view.ts')
      expect(stored).toContain('createIsomorphicFn()')
      expect(stored).toContain('getCookie(FEED_VIEW_COOKIE)')
      expect(read('lib', 'curation', 'feed-view.ts')).toMatch(
        /useSyncExternalStore\(\s*subscribeToFeedView,\s*currentFeedView,\s*readFeedView,\s*\)/,
      )
    })

    it('is the Saved page’s list, from the one component that draws it', () => {
      expect(read('components', 'feed-body.tsx')).toContain('<EventAgenda')
      expect(read('routes', 'saved.tsx')).toContain('<FeedBody')
      expect(read('routes', 'saved.tsx')).not.toContain('<EventAgenda')
      expect(read('routes', 'index.tsx')).not.toContain('<EventAgenda')
    })
  })

  describe('the discovery rail', () => {
    const rail = () => read('components', 'discovery-rail.tsx')

    it('draws each panel it is waiting for', () => {
      expect(rail()).toContain('FollowSuggestionsSkeleton')
      expect(rail()).toContain('TopicCloudSkeleton')
    })

    it('waits per panel, so one read landing does not hold the other back', () => {
      const source = rail()
      expect(source).toMatch(
        /pending: suggestionsPending,?\s*\n?[^=]*} = suggestionsRead\(/,
      )
      expect(source).toMatch(/const topicsPending =\s*\n\s*!topics/)
    })

    it('stands in only for an entry with nothing in it', () => {
      const source = rail()
      const assigned = source.slice(source.indexOf('const topicsPending ='))
      expect(assigned.indexOf('data === undefined')).toBeGreaterThan(-1)
      expect(assigned.indexOf('data === undefined')).toBeLessThan(
        assigned.indexOf('Fetch !== '),
      )
      expect(source).not.toContain('useEverTrue')
      for (const [, args] of source.matchAll(
        /useFirstKnown\(([\s\S]*?)\)\n/g,
      )) {
        expect(args, 'every latch is keyed by the viewer').toContain(
          'viewerDid',
        )
      }
    })

    it('reads fetchStatus, so a failed read falls through to no rail at all', () => {
      const source = rail()
      expect(source).toMatch(/suggestionsFetch !== 'idle'/)
      expect(source).toMatch(/topicsFetch !== 'idle'/)
    })

    it('counts an unknown viewport as waiting, where the fetch gate does not', () => {
      const source = rail()
      expect(source).toContain('const waitingOnViewport = screened === null')
      const assigned = source.slice(source.indexOf('const topicsPending ='))
      expect(assigned.indexOf('data === undefined')).toBeLessThan(
        assigned.indexOf('waitingOnViewport'),
      )
    })

    it('still paints nothing when there is nothing to wait for', () => {
      expect(rail()).toContain(
        'if (suggestionsPanel === null && topicCloud === null) return null',
      )
    })
  })

  it('leaves All Events a route of its own, so it survives a refresh', () => {
    const source = read('routes', 'events.index.tsx')
    expect(source).toContain("createFileRoute('/events/')")
    expect(source).toContain('validateSearch: toUrlFilters')
    expect(source).toContain('eventsInfiniteQuery(')
  })

  it('keeps /feed resolving, for the links and returnTo values already out there', () => {
    const source = read('routes', 'feed.tsx')
    expect(source).toMatch(/redirect\(\{\s*to: '\/'/)
  })
})

describe('the header nav', () => {
  it('is rendered from the shared nav model', () => {
    expect(read('components', 'site-header.tsx')).toContain('HEADER_NAV.map(')
    expect(read('components', 'mobile-nav.tsx')).toContain('BOTTOM_NAV.map(')
  })

  it('hands both model flags to every row it renders', () => {
    for (const file of ['site-header.tsx', 'mobile-nav.tsx']) {
      const source = read('components', file)
      expect(source).toContain('search={tabSearch(item)')
      expect(source).toContain('activeOptions={item.activeOptions}')
    }
  })

  it('has no placeholder tabs left in it', () => {
    const source = read('components', 'site-header.tsx')
    expect(source).not.toContain('UPCOMING_TABS')
    expect(source).not.toContain('Coming soon')
  })

  it('still sends the bottom nav and the search alias to the filtered feed', () => {
    expect(BOTTOM_NAV.map((item) => item.to)).toContain('/events')
    expect(read('routes', 'search.tsx')).toMatch(
      /redirect\(\{\s*to: '\/events'/,
    )
  })
})
