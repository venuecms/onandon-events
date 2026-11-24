// Lives in packages/core, re-exported from its old path because apps/web's
// browser code reads it too — and because core's own renderers (the RSS feed
// and the calendar export) need the plain-text half. VEN-1116 is what removes
// this arrow.

export * from '@onandon-events/core/markdown'
