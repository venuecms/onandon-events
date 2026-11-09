/**
 * The product name, written once (VEN-1015).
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
export const BRAND_NAME = 'Venue Events'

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
 * The name as a home screen can carry it — the first word, derived rather
 * than spelled a second time.
 *
 * A launcher shows about eleven characters under an icon, and the full name
 * is twelve. Truncation would pick its own abbreviation; this picks one that
 * reads.
 */
export const BRAND_SHORT_NAME = BRAND_NAME.split(' ')[0]

/**
 * The name as a filename can carry it — derived rather than spelled a second
 * time, so the two cannot drift.
 *
 * The character class is the point as much as the slug: this ends up inside
 * a `Content-Disposition: filename="…"` quoted string, where a quote or a
 * control character would break the header, and on the viewer's disk, where
 * a slash would not survive. Collapsing everything that is not a letter or a
 * digit leaves nothing that either one has to worry about.
 */
export const BRAND_SLUG = BRAND_NAME.toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-|-$/g, '')
