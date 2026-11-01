import { createFileRoute } from '@tanstack/react-router'
import { dropHandler, runStoreDrop } from '#/lib/db/ops'

// The VEN-972 stage-5 deletion. Requires STORE_OPS_TOKEN as a Bearer header
// (503 unset, 401 otherwise). GET always dry-runs; the deletion itself takes
// POST + ?confirm=drop, and runs behind a SAFE verdict from the embedded
// gate (409 when refused) unless &force=unsafe explicitly waives it — the
// accepted-loss cutover: the gate's redis-only events, extras, and presence
// fields are abandoned (an empty events table still refuses). The status
// line keeps the verdict either way: an unsafe dry-run is 409 with the plan
// in the body. Idempotent and re-verified on every call; see
// src/lib/db/ops.ts for the contract.
const handler = dropHandler({
  drop: runStoreDrop,
  token: () => process.env.STORE_OPS_TOKEN,
})

export const Route = createFileRoute('/api/store/drop')({
  server: {
    handlers: {
      GET: ({ request }) => handler(request),
      POST: ({ request }) => handler(request),
    },
  },
})
