/**
 * The product name, written once.
 *
 * Here rather than in apps/web because the OAuth client metadata carries it —
 * it is the label a viewer's PDS renders on its consent screen — and that
 * metadata is served by whichever host runs the backend. The derivation only a
 * front end needs (the launcher label) stays in apps/web's `brand.ts`, which
 * re-exports this.
 *
 * Lowercase in every position, including the start of a sentence. That is the
 * name, not a typo waiting to be sentence-cased by the next person to read it:
 * capitalising it anywhere would be a second spelling, and the scan in
 * `apps/web/src/lib/brand.test.ts` is deliberately case-insensitive so a
 * re-capitalised hardcode fails rather than blends in.
 *
 * Deliberately not the hostname: the app is served at events.onandon.cc, while
 * `atoll.events` lives on as the scope of the iCalendar UIDs. That one is an
 * identifier, and renaming an identifier renames nothing while breaking what
 * already points at it.
 */
export const BRAND_NAME = 'onandon'

/**
 * The name as a filename can carry it — derived rather than spelled a second
 * time, so the two cannot drift.
 *
 * The character class is the point as much as the slug: this ends up inside
 * a `Content-Disposition: filename="…"` quoted string, where a quote or a
 * control character would break the header, and on the viewer's disk, where
 * a slash would not survive. Collapsing everything that is not a letter or a
 * digit leaves nothing that either one has to worry about. It was load-bearing
 * under VEN-1095, whose name held an ampersand between two spaces; VEN-1102
 * respelled that as the single word `onandon`, so the collapse is back to
 * being defensive — kept because the name a rename picks is not this file's
 * to assume. Since VEN-1104 the `toLowerCase` is a no-op for the same reason:
 * the slug has to be lowercase whatever casing the name arrives in, and that
 * the two now agree is a property of this name, not of the derivation.
 */
export const BRAND_SLUG = BRAND_NAME.toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-|-$/g, '')
