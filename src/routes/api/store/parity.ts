import { createFileRoute } from '@tanstack/react-router'
import { parityHandler, runStoreParity } from '#/lib/db/ops'

// Read-only: the VEN-972 parity gate, run where the store credentials live.
// 200 = SAFE to cut over, 409 = gaps remain (report in the body either way).
// Requires STORE_OPS_TOKEN (Bearer header or ?token=); see src/lib/db/ops.ts
// for the contract.
const handler = parityHandler({
  parity: runStoreParity,
  token: () => process.env.STORE_OPS_TOKEN,
})

export const Route = createFileRoute('/api/store/parity')({
  server: {
    handlers: {
      GET: ({ request }) => handler(request),
    },
  },
})
