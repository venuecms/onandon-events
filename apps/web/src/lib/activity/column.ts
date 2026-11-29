import type { Translator } from '#/lib/i18n/translate'

// `null` (viewport unknown during SSR) means don't fetch yet, not never.

// Tailwind's `lg`; activity/column.test.ts keeps it in step with the aside's
// `hidden lg:block`.
export const ACTIVITY_COLUMN_MEDIA = '(min-width: 64rem)'

export function shouldFetchActivityColumn(onScreen: boolean | null): boolean {
  return onScreen === true
}

// Every outcome gets distinct words: clearing a polite live region announces
// nothing.
export function activityColumnStatus(
  t: Translator,
  pending: boolean,
  payload: { items: unknown[]; degraded: boolean } | undefined,
): string {
  if (pending) return t('activity.statusLoading')
  if (payload === undefined) return ''
  if (payload.degraded) return t('activity.statusFailed')
  const { length } = payload.items
  if (length === 0) return t('activity.empty')
  // A catalog entry, not a ternary: Slovak has a third plural form for 2–4.
  return t('activity.statusLoaded', { count: length })
}
