/**
 * The product name, written once (VEN-1015, renamed again by VEN-1095,
 * respelled as one word by VEN-1102 and lowercased by VEN-1104).
 *
 * Lowercase in every position, including the start of a sentence — which
 * `footer.tagline` is. That is the name, not a typo waiting to be sentence-
 * cased by the next person to read it: capitalising it anywhere would be a
 * second spelling, and the scan in brand.test.ts is deliberately
 * case-insensitive so a re-capitalised hardcode fails rather than blends in.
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
export const BRAND_NAME = 'onandon'

/**
 * The sentence the install dialog gets.
 *
 * The *page* description is `meta.description` in the catalogs, because a
 * document in Swedish needs a Swedish search snippet (VEN-1096). This
 * constant stays for the PWA manifest, which is a static artifact at a URL
 * with no locale in it and so has one language to offer.
 *
 * The two therefore say the same thing twice, which is exactly the drift this
 * constant's own docblock used to warn about — so brand.test.ts asserts they
 * agree. The English catalog entry is the copy to edit; this is the copy that
 * has to follow.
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
 * abbreviation, and this picks one that reads. "onandon" is seven characters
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
