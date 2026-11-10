import type { Translator } from '#/lib/i18n/translate'
import type { MapEventsData, MapEventsPayload } from './points'

// What the map can say about itself. Most calendar records carry no
// coordinates at all, so a map showing far fewer events than the feed is the
// normal case rather than a fault — this sentence is what stops it reading as
// one.
//
// Both notes take the translator rather than reaching for one, which keeps
// them pure functions over a payload — coverage.test.ts asserts all eight
// sentences without standing a React tree up.
//
// One whole catalog entry per case, where this file used to glue three
// fragments together. German inflects the adjective with the article and
// Slovak inflects both adjective and noun with the number, so "matching"
// cannot be a word glued to "event" and a plural cannot be an "s".

/**
 * The first line of the page's counts: which events the map is drawing from.
 *
 * Two finished sentences joined by a space when a filter is on, rather than
 * one message with the clause embedded: the two vary independently.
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
  // `label` prints and `count` selects the plural form — separate params
  // because the events listing passes "24+" as the label off an inexact count.
  // A number, not `String(matched)`: interpolate groups a numeric param and
  // leaves a string one verbatim.
  return `${scopeSentence} ${t('common.matchesFilters', {
    count: matched,
    label: matched,
  })}`
}

export function mapCoverageNote(
  t: Translator,
  payload: Pick<MapEventsData, 'matched' | 'plottable' | 'plotted'>,
  // Whether any filter is narrowing the set: "3 of 48 matching events" on an
  // unfiltered map invites the question "matching what?".
  filtered: boolean,
): string {
  const { matched, plottable, plotted } = payload
  if (matched === 0) {
    // An unfiltered empty index is a cold start, not a bad query.
    return filtered ? t('map.coverage.noneMatch') : t('common.indexEmpty')
  }
  // The singular reading is the `one` form of each entry rather than a branch
  // here, so Slovak's one/few/many split falls where its grammar puts it.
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
  // `count` is `plotted`, not `matched`: the verb agrees with the number of
  // events on the map ("1 of 5 … has", "9 of 40 … have"). `total` only prints.
  return filtered
    ? t('map.coverage.someFiltered', { count: plotted, total: matched })
    : t('map.coverage.some', { count: plotted, total: matched })
}
