/**
 * The product name, written once.
 *
 * Here rather than in apps/web because the OAuth client metadata carries it —
 * it is the label a viewer's PDS renders on its consent screen — and that
 * metadata is served by whichever host runs the backend. The derivations that
 * only a front end needs (the launcher label, the filename slug) stay in
 * apps/web's `brand.ts`, which re-exports this.
 *
 * Lowercase in every position, including the start of a sentence. That is the
 * name, not a typo waiting to be sentence-cased by the next person to read it:
 * capitalising it anywhere would be a second spelling, and the scan in
 * `apps/web/src/lib/brand.test.ts` is deliberately case-insensitive so a
 * re-capitalised hardcode fails rather than blends in.
 *
 * Deliberately not the hostname. atoll.events still serves the app and still
 * scopes the iCalendar UIDs; those are identifiers, and renaming an identifier
 * renames nothing while breaking what already points at it.
 */
export const BRAND_NAME = 'onandon'
