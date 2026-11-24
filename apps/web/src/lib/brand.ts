import { BRAND_NAME, BRAND_SLUG } from '@onandon/events-core/brand'

export { BRAND_NAME, BRAND_SLUG }

export const BRAND_DESCRIPTION =
  'Discover, search, and follow events published on the AT Protocol.'

/**
 * About what a launcher shows under an icon before it truncates, which the
 * name fits whole — so the manifest's `short_name` is the name. A longer one
 * has to pick its own short form rather than be cut off mid-word, which is
 * what brand.test.ts fails on.
 */
export const LAUNCHER_LABEL_BUDGET = 11
