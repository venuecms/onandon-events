import { BRAND_NAME } from '@onandon/core/brand'

// The name itself lives in @onandon/core, which serves the OAuth client metadata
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
 * abbreviation, and this picks one that reads. "on+on" is five characters
 * and goes under the icon intact, so the fallback is dead for now — it stays
 * because "Venue Events" was twelve and needed it, and the next rename may be
 * long again. Exported for the test that keeps the unused branch honest.
 */
export function shortName(name: string): string {
  return name.length <= LAUNCHER_LABEL_BUDGET ? name : name.split(' ')[0]
}

export const BRAND_SHORT_NAME = shortName(BRAND_NAME)

// Derived in @onandon/core, where the calendar export that puts it in a
// Content-Disposition header now lives. Re-exported so the PWA manifest and
// the export button keep one import to reach for.
export { BRAND_SLUG } from '@onandon/core/brand'
