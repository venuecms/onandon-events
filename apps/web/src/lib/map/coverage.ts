import type { Translator } from '#/lib/i18n/translate'
import type { MapEventsData, MapEventsPayload } from './points'

// One whole catalog entry per case rather than glued fragments: German and
// Slovak inflect "matching" and the noun with the article and number.

/** Two sentences joined rather than one message with an embedded clause: they vary independently. */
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
  // A number, not `String(matched)`: interpolate groups a numeric param.
  return `${scopeSentence} ${t('common.matchesFilters', {
    count: matched,
    label: matched,
  })}`
}

export function mapCoverageNote(
  t: Translator,
  payload: Pick<MapEventsData, 'matched' | 'plottable' | 'plotted'>,
  filtered: boolean,
): string {
  const { matched, plottable, plotted } = payload
  if (matched === 0) {
    return filtered ? t('map.coverage.noneMatch') : t('common.indexEmpty')
  }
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
  // `count` is `plotted`: the verb agrees with the events on the map.
  return filtered
    ? t('map.coverage.someFiltered', { count: plotted, total: matched })
    : t('map.coverage.some', { count: plotted, total: matched })
}
