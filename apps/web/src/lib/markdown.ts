// Lives in packages/core, re-exported from its old path because apps/web's
// browser code reads it too — and because core's own renderers (the RSS feed
// and the calendar export) need the plain-text half. One copy, read from both
// sides of the HTTP boundary.

export * from '@onandon/events-core/markdown'
