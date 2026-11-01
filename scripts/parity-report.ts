// The parity report printer, shared by scripts/verify-store-parity.ts and
// scripts/drop-redis-event-keyspace.ts so the report the operator reads
// before confirming a drop is rendered identically to the one the gate
// prints — same classifications, same warnings, same residual tally.
import type { Gap, ParityReport } from '../src/lib/db/parity.ts'

const DAY_MS = 24 * 60 * 60 * 1000

// A labeled count with its sample listed underneath — one argument carries
// both, so a line can never pair one category's count with another's sample.
function line(label: string, gap: Gap): void {
  const lines = gap.sample.map((s) => `      ${s}`)
  if (gap.count > gap.sample.length) {
    lines.push(`      … and ${gap.count - gap.sample.length} more`)
  }
  console.log(
    `  ${label}: ${gap.count}${lines.length ? '\n' + lines.join('\n') : ''}`,
  )
}

export function printReport(report: ParityReport): void {
  const iso = (ms: number) => new Date(ms).toISOString()
  const e = report.events
  const x = report.extras
  const p = report.presence
  const r = report.repos
  const horizonDays = Math.round((report.nowMs - report.cutoffMs) / DAY_MS)
  const horizonSource = process.env.EVENT_MAX_AGE_DAYS
    ? `EVENT_MAX_AGE_DAYS=${process.env.EVENT_MAX_AGE_DAYS}`
    : 'EVENT_MAX_AGE_DAYS unset — built-in default'
  console.log(
    `store parity @ ${iso(report.nowMs)} — generation ${report.generation}`,
  )
  console.log(
    `ingest horizon ${horizonDays} days (${horizonSource}), cutoff ${iso(report.cutoffMs)}`,
  )
  if (!process.env.EVENT_MAX_AGE_DAYS) {
    console.log(
      'WARNING: verify this matches production — a shorter horizon here would hide genuine gaps as "behind horizon"',
    )
  }
  console.log('')
  console.log(
    `events   redis ${e.redisKeys} keys (${e.redisIndexed} indexed) · pg ${e.pgRows} rows · matched ${e.matched}`,
  )
  line('redis-only missing (BLOCKS CUTOVER)', e.missing)
  line('redis-only behind horizon (expected)', e.behindHorizon)
  line(
    'redis-only clock divergence (expected, stage-4 trade)',
    e.clockDivergence,
  )
  line('redis-only unparseable payload', e.unparseable)
  line('pg-only (expected: evictions, trim timing)', e.pgOnly)
  console.log('')
  console.log(
    `extras   redis ${x.redisKeys} keys (${x.legacyUriKeys} legacy uri-shaped) · pg ${x.pgRows} rows · matched ${x.matched}`,
  )
  line('redis-only missing (BLOCKS CUTOVER)', x.missing)
  line('redis-only orphan, no pg event (expected)', x.orphanNoPgEvent)
  line('pg-only', x.pgOnly)
  console.log('')
  console.log(`presence redis ${p.redisFields} dids · pg ${p.pgRows} rows`)
  line('redis-only (BLOCKS CUTOVER)', p.redisOnly)
  line('pg-only', p.pgOnly)
  console.log('')
  console.log(
    `repos    redis knows ${r.redisKnown} · pg repo_state ${r.pgRows} rows, ${r.pgStamped} stamped gen ${report.generation}`,
  )
  if (r.pgStamped < r.redisKnown) {
    console.log(
      `  note: ${r.redisKnown - r.pgStamped} repos not yet re-walked under this generation — gaps above may still self-heal`,
    )
  }
  const residual = Object.entries(report.residual).sort()
  if (residual.length) {
    console.log('')
    console.log(
      'NOT AUDITED — these families STAY in redis after cutover (rsvp/post/activity are live user data; the rest are rebuildable). Delete only the event keyspace; do NOT flush the prefix:',
    )
    for (const [family, count] of residual) {
      console.log(`  ${family}: ${count} keys`)
    }
  }
  console.log('')
  console.log(
    report.safeToCutOver
      ? 'verdict: SAFE — pg holds everything in the audited event keyspace (events, extras, venue presence)'
      : 'verdict: NOT SAFE to cut over — genuine gaps above must be zero first',
  )
}
