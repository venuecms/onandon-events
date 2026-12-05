export const ROBOTS_FILE = 'robots.txt'

/**
 * A tag chip's href is built from the URL it sits on, so following chips
 * accumulates filters and the crawlable space has no bound. No query string on
 * any path is worth crawling, so one rule covers every filtered feed.
 *
 * Not `/?`: a parser predating RFC 9309 wildcards drops a rule's query and
 * reads that as `/`, disallowing the whole site.
 */
const FILTERED_FEEDS = ['/*?'] as const

/** A prefix, so this covers `/map?…` too. No other route begins "map". */
const APP_ONLY = ['/map'] as const

/**
 * `/saved` and `/login` want a session or are the auth round trip; `/welcome`
 * is the onboarding funnel, not content, and it pays a discovery read. The
 * activity feed is not here: it renders signed-out, so it is a page like any.
 */
const NOT_CONTENT = ['/saved', '/login', '/welcome'] as const

export const DISALLOWED = [
  ...FILTERED_FEEDS,
  ...APP_ONLY,
  ...NOT_CONTENT,
] as const

/**
 * `vercel.json` rewrites both onto this origin, and the client fetches them
 * while a crawler renders the page — so the query rule has to let them past or
 * the page it renders has no events in it.
 */
export const ALLOWED = ['/v1/', '/api/'] as const

export type RobotsRule = { allow: boolean; pattern: string }
export type RobotsGroup = { agents: string[]; rules: RobotsRule[] }

/** `*` is any sequence and a trailing `$` anchors the end; the rest is literal. */
function toRegExp(pattern: string): RegExp {
  const anchored = pattern.endsWith('$')
  const body = anchored ? pattern.slice(0, -1) : pattern
  const escaped = body
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
  return new RegExp(`^${escaped}${anchored ? '$' : ''}`)
}

/** Reads the published text, so a malformed directive yields no rule. */
export function parseRobots(text: string): RobotsGroup[] {
  const groups: RobotsGroup[] = []
  let open: RobotsGroup | undefined
  for (const raw of text.split('\n')) {
    const line = raw.replace(/#.*$/, '').trim()
    if (!line) continue
    const match = /^(user-agent|allow|disallow)\s*:\s*(\S*)$/i.exec(line)
    if (!match) continue
    const directive = match[1].toLowerCase()
    const value = match[2]
    if (directive === 'user-agent') {
      // Consecutive agent lines share one group; a rule line closes it.
      if (!open || open.rules.length > 0) {
        open = { agents: [], rules: [] }
        groups.push(open)
      }
      open.agents.push(value)
      continue
    }
    if (!open || !value) continue
    open.rules.push({ allow: directive === 'allow', pattern: value })
  }
  return groups
}

/**
 * RFC 9309 precedence: the longest matching pattern decides, and an `Allow`
 * takes a tie. `url` is the path with its query, which is what a rule matches.
 */
export function isAllowed(url: string, group: RobotsGroup): boolean {
  let verdict = true
  let longest = -1
  for (const rule of group.rules) {
    if (!toRegExp(rule.pattern).test(url)) continue
    if (rule.pattern.length > longest) {
      longest = rule.pattern.length
      verdict = rule.allow
    } else if (rule.pattern.length === longest && rule.allow) {
      verdict = true
    }
  }
  return verdict
}

export function serializeRobots(): string {
  return [
    "# A tag chip's href is built from the URL it sits on, so following chips",
    '# accumulates filters into an unbounded set of URLs that all serve the same',
    '# events. The pages carrying the content — the feed itself, and every event',
    '# and venue page — stay open.',
    '',
    'User-agent: *',
    ...DISALLOWED.map((pattern) => `Disallow: ${pattern}`),
    ...ALLOWED.map((pattern) => `Allow: ${pattern}`),
    '',
  ].join('\n')
}
