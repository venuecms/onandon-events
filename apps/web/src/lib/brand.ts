import { BRAND_NAME } from '@atoll/core/brand'

// The name itself lives in @atoll/core, which serves the OAuth client metadata
// that puts it on a viewer's consent screen. Re-exported here so the surfaces
// that render it keep one import to reach for; brand.test.ts is the authority
// on what that set is.
export { BRAND_NAME }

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
