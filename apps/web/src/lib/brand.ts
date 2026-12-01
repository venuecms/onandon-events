import {
  BRAND_NAME,
  BRAND_SLUG,
  COMPANY_NAME,
  COMPANY_URL,
} from '@onandon/events-core/brand'

export { BRAND_NAME, BRAND_SLUG, COMPANY_NAME, COMPANY_URL }

/**
 * The header's logo already carries the company, so its wordmark says the rest.
 * brand.test.ts holds the name to leading with the company.
 */
export const BRAND_NAME_WITHOUT_COMPANY = BRAND_NAME.slice(
  COMPANY_NAME.length,
).trim()

export const BRAND_DESCRIPTION =
  'Discover, search, and follow events published on the AT Protocol.'

/** The manifest's `short_name` is the full name, so it must fit a launcher label. */
export const LAUNCHER_LABEL_BUDGET = 12
