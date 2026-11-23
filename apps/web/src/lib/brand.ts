import { BRAND_NAME } from '@onandon/core/brand'

export { BRAND_NAME }

export const BRAND_DESCRIPTION =
  'Discover, search, and follow events published on the AT Protocol.'

/** About what a launcher shows under an icon before it truncates. */
export const LAUNCHER_LABEL_BUDGET = 11

/** Whole if it fits, else the first word: truncation would pick worse. */
export function shortName(name: string): string {
  return name.length <= LAUNCHER_LABEL_BUDGET ? name : name.split(' ')[0]
}

export const BRAND_SHORT_NAME = shortName(BRAND_NAME)

export { BRAND_SLUG } from '@onandon/core/brand'
