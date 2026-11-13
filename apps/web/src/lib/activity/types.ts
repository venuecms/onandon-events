// Moved to packages/core (VEN-1108). Re-exported from its old path because
// apps/web's browser code reads it too, and that half of it belongs in
// packages/contracts rather than in a backend package — VEN-1110 puts it
// there, and this file is the one place that then changes.

export * from '@atoll/core/activity/types'
