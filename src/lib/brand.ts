/**
 * The product name, written once (VEN-1015, renamed again by VEN-1095).
 *
 * It reaches a viewer from nine places that have no reason to know about
 * each other — the header, the document title, the footer, the onboarding
 * heading, the consent screen their PDS renders from our OAuth client
 * metadata, the calendar file their calendar program imports, the install
 * dialog and home screen label, the Saved page's account of what the index
 * holds, and the title their feed reader files the RSS subscription under —
 * so it lives here and every one of them reads it.
 * brand.test.ts holds that line, and is the authority on the count: this
 * list is prose and drifts, `SURFACES` there does not.
 *
 * Deliberately not the hostname. atoll.events still serves the app and still
 * scopes the iCalendar UIDs; those are identifiers, and renaming an
 * identifier renames nothing while breaking what already points at it.
 */
export const BRAND_NAME = 'On & On'

/** What the app is, in the one line a browser tab and a search result gets. */
export const BRAND_TAGLINE = 'events across the open social web'

/**
 * The sentence a search result and an install dialog both get.
 *
 * Here rather than in `__root.tsx` because the install dialog is a second
 * reader of it (VEN-1016), and a product described two ways is a product
 * described badly.
 */
export const BRAND_DESCRIPTION =
  'Discover, search, and follow events published on the AT Protocol.'

/**
 * About what a launcher shows under an icon before it truncates.
 *
 * Eleven, which is what made "Venue Events" too long at twelve — the number
 * the old first-word derivation was written against, now written down.
 */
export const LAUNCHER_LABEL_BUDGET = 11

/**
 * The name as a home screen can carry it — derived rather than spelled a
 * second time, so the two cannot drift.
 *
 * Whole if it fits, else the first word: truncation would pick its own
 * abbreviation, and this picks one that reads. "On & On" is seven characters
 * and goes under the icon intact, so the fallback is dead for now — it stays
 * because "Venue Events" was twelve and needed it, and the next rename may be
 * long again. Exported for the test that keeps the unused branch honest.
 */
export function shortName(name: string): string {
  return name.length <= LAUNCHER_LABEL_BUDGET ? name : name.split(' ')[0]
}

export const BRAND_SHORT_NAME = shortName(BRAND_NAME)

/**
 * The name as a filename can carry it — derived rather than spelled a second
 * time, so the two cannot drift.
 *
 * The character class is the point as much as the slug: this ends up inside
 * a `Content-Disposition: filename="…"` quoted string, where a quote or a
 * control character would break the header, and on the viewer's disk, where
 * a slash would not survive. Collapsing everything that is not a letter or a
 * digit leaves nothing that either one has to worry about — and since
 * VEN-1095 that is load-bearing rather than defensive: the name holds an
 * ampersand, which collapses with the spaces around it into the single
 * separator of `on-on`.
 */
export const BRAND_SLUG = BRAND_NAME.toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-|-$/g, '')
