// Which language a request gets lives in packages/core — the API answers
// the same question for the same request — re-exported from its old path
// because the picker and the root route read it too.

export * from '@onandon-events/core/i18n/detect'
