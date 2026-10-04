import type { MapEventsPayload } from './points'

// What the map can say about itself. Most calendar records carry no
// coordinates at all, so a map showing far fewer events than the feed is the
// normal case rather than a fault — this sentence is what stops it reading as
// one, and it distinguishes "nothing to plot" from "plotted a capped slice".

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

export function mapCoverageNote(
  payload: Pick<MapEventsPayload, 'matched' | 'plottable' | 'plotted'>,
  // Whether any filter is narrowing the set. Every sentence below reads
  // differently without one: "3 of 48 matching events" on an unfiltered map
  // invites the question "matching what?", and an empty index blames the
  // viewer for a query they never typed.
  filtered: boolean,
): string {
  const { matched, plottable, plotted } = payload
  // "matching event(s)" only when something is actually being matched
  // against; otherwise these are simply the events in the index.
  const subject = (count: number) =>
    plural(count, filtered ? 'matching event' : 'event')
  const theOne = filtered ? 'The one matching event' : 'The one event'
  if (matched === 0) {
    return filtered
      ? 'No events match these filters.'
      : 'No events in the index yet — check back soon.'
  }
  if (plottable === 0) {
    // Spelled out in the singular: "None of the 1 matching event publish"
    // is the kind of copy that makes a page feel unfinished.
    return matched === 1
      ? `${theOne} publishes no map coordinates.`
      : `None of the ${subject(matched)} publish map coordinates.`
  }
  if (plotted < plottable) {
    // subject(), not a bare count: `plottable` is how many of the *matching*
    // events are geocoded, so under a filter a plain "1200 events" reads as
    // an index-wide figure.
    return `Showing the ${plotted} soonest of ${subject(plottable)} with map coordinates.`
  }
  if (plottable === matched) {
    return matched === 1
      ? `${theOne} is on the map.`
      : `All ${subject(matched)} are on the map.`
  }
  return `${plotted} of ${subject(matched)} have map coordinates.`
}
