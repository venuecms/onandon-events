import type { Translator } from '#/lib/i18n/translate'
import type { MapEventsData, MapEventsPayload } from './points'

// What the map can say about itself. Most calendar records carry no
// coordinates at all, so a map showing far fewer events than the feed is the
// normal case rather than a fault — this sentence is what stops it reading as
// one.
//
// Both notes take the translator rather than reaching for one (VEN-1096):
// these are pure functions over a payload, which is what lets coverage.test.ts
// assert all eight sentences without standing a React tree up, and the map
// route is the only caller — it has a `t` from the context already.
//
// The sentences are whole catalog entries, one per case, which is why there
// are eight of them where this file used to glue together three fragments.
// `plural(count, filtered ? 'matching event' : 'event')` is English-only
// thinking twice over: it builds a plural by appending "s", and it swaps a
// bare noun for an adjective-plus-noun inside a sentence whose other words
// never move. In German the adjective takes a case ending from the article it
// follows, and in Slovak both the adjective and the noun inflect with the
// number — so "matching" cannot be a separately translated word glued to
// "event", and "event"/"events" cannot be an "s". Each case gets its own key
// with its own plural forms instead, and `selectPlural` picks the form the
// viewer's language actually distinguishes.

/**
 * The first line of the page's counts: which events the map is drawing from.
 *
 * Two sentences joined by a space when a filter is on, rather than one
 * message with the match clause embedded: the scope sentence and the match
 * clause vary independently, and joining two finished sentences is the one
 * composition that survives translation intact.
 */
export function mapScopeNote(
  t: Translator,
  payload: Pick<MapEventsPayload, 'scope' | 'total' | 'matched'>,
  filtered: boolean,
): string {
  const { scope, total, matched } = payload
  const scopeSentence =
    scope === 'followed'
      ? t('map.scope.followed')
      : t('common.aggregated', { count: total })
  if (!filtered) return scopeSentence
  // `label` prints and `count` selects the plural form. They are the same
  // number here, but the events listing passes "24+" as the label off an
  // inexact count — so the two are separate params in the catalog rather than
  // one, and this is the caller that makes them agree.
  //
  // Passed as a *number*, not `String(matched)`: interpolate leaves a string
  // param verbatim and groups a numeric one, so stringifying here printed
  // "12345 matchar" beside a correctly grouped "12 345 evenemang".
  return `${scopeSentence} ${t('common.matchesFilters', {
    count: matched,
    label: matched,
  })}`
}

export function mapCoverageNote(
  t: Translator,
  payload: Pick<MapEventsData, 'matched' | 'plottable' | 'plotted'>,
  // Whether any filter is narrowing the set. Every sentence below reads
  // differently without one: "3 of 48 matching events" on an unfiltered map
  // invites the question "matching what?", and an empty index blames the
  // viewer for a query they never typed.
  filtered: boolean,
): string {
  const { matched, plottable, plotted } = payload
  if (matched === 0) {
    // An unfiltered empty index is a cold start, not a bad query.
    return filtered ? t('map.coverage.noneMatch') : t('common.indexEmpty')
  }
  // The singular reading ("The one matching event publishes no map
  // coordinates") is the `one` form of each entry rather than a branch here,
  // which is what lets a language whose split is not at one — Slovak's
  // one/few/many — put the boundary where its own grammar does.
  if (plottable === 0) {
    return filtered
      ? t('map.coverage.noCoordsFiltered', { count: matched })
      : t('map.coverage.noCoords', { count: matched })
  }
  if (plottable === matched) {
    return filtered
      ? t('map.coverage.allFiltered', { count: matched })
      : t('map.coverage.all', { count: matched })
  }
  // `count` is `plotted`, not `matched`: the sentence's verb agrees with the
  // number of events that *are* on the map ("1 of 5 … has", "9 of 40 … have"),
  // so that is the number plural selection has to read. `total` carries the
  // matched count, which only ever prints.
  return filtered
    ? t('map.coverage.someFiltered', { count: plotted, total: matched })
    : t('map.coverage.some', { count: plotted, total: matched })
}
