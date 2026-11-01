// The stage-5 deletion (VEN-972): remove the redis event keyspace once
// Postgres provably holds it. Wraps the parity gate rather than trusting a
// prior run of it — the gate audits the exact keyspace snapshot this run
// deletes, so "verified" and "dropped" can never refer to two different
// sets of keys.
//
// What it deletes is exactly what the gate audits as the cutover's keyspace:
// event payload keys, extras sidecars (including legacy uri-shaped ones),
// and the captured members of the by-start order zset and the
// venue-presence hash — the containers are emptied member-wise from the
// same snapshot the gate saw (redis removes an emptied key itself), never
// UNLINKed live. Two audited-adjacent families deliberately survive:
// - REPOS_KEY: getKnownRepos() still serves the backfill walk from redis
//   until the redis leg leaves store.ts — deleting it would blind ingestion,
//   not reclaim dead data. The gate reads it as a coverage signal only.
// - the residual families (rsvp/post/activity user data, rebuildable derived
//   indexes, repo sync/rev caches): tallied by the report, never swept here.
//
// Deleting while the dual-write mirror still runs is safe but not final —
// the mirror repopulates event keys as ingest proceeds (each one already in
// pg by the same write). The reclaim sticks once the redis leg is removed;
// re-running the drop is idempotent and re-verifies every time.
//
// Pure module, same contract as parity.ts: clients come in as parameters,
// relative .ts-extension imports so the plain-node script resolves it.
import {
  verifyStoreParity,
  sweepKeyspace,
  AUDITED_PREFIXES,
  AUDITED_SINGLES,
} from './parity.ts'
import {
  EVENT_PREFIX,
  EXTRAS_PREFIX,
  ORDER_KEY,
  VENUE_PRESENCE_KEY,
  eventKey,
  extrasKeyOfId,
} from '../events/store-keys.ts'
import type { ParityRedis, ParityReport } from './parity.ts'
import type { DbConn } from './migrations.ts'

export type DropRedis = ParityRedis & {
  unlink: (keys: string[]) => Promise<number>
  zRange: (key: string, start: number, stop: number) => Promise<string[]>
  zRem: (key: string, members: string[]) => Promise<number>
  hDel: (key: string, fields: string[]) => Promise<number>
}

// What a confirmed run would remove: per-family key counts plus the member
// counts of the two containers, so the dry-run prints the same numbers the
// deletion acts on.
export type DropPlan = {
  events: number
  extras: number
  orderMembers: number
  presenceFields: number
}

export type DropDeleted = {
  keys: number
  orderMembers: number
  presenceFields: number
}

// Whether a run proceeded past an UNSAFE verdict is readable off the report
// every outcome already carries (`!report.safeToCutOver` on a non-refused
// kind) — deliberately not a second field, so the two can never disagree.
export type DropOutcome =
  | { kind: 'refused'; report: ParityReport }
  | { kind: 'dry-run'; report: ParityReport; plan: DropPlan }
  | {
      kind: 'dropped'
      report: ParityReport
      plan: DropPlan
      deleted: DropDeleted
    }

export type DropOptions = {
  redis: DropRedis
  db: DbConn
  nowMs: number
  // false = dry-run: verify, plan, delete nothing.
  confirm: boolean
  // Waive the SAFE requirement: the gate still runs and its report still
  // ships with the outcome, but an UNSAFE verdict no longer refuses — the
  // operator accepts the losses (VEN-972). Force abandons every class the
  // gate blocks on: redis-only events, extras sidecars, and venue-presence
  // fields. Recovery is only what ingestion re-pulls — a repo re-walks when
  // its rev moves past its last complete walk or that walk predates the
  // current store generation, and a venue's presence re-mirrors on its next
  // publish — so a record sitting behind a rev-skip stays gone until its
  // repo publishes again, and one deleted at (or gone with) its source is
  // gone for good. One floor survives force: an events table with zero rows
  // still refuses, because that is a mis-pointed or unmigrated DATABASE_URL
  // classifying every redis event as missing, not an accepted loss.
  force: boolean
}

// UNLINK over DEL, chunked: the event keyspace is tens of thousands of keys,
// and one variadic call per chunk keeps the round trips bounded while UNLINK
// moves the actual reclaim off the server's command loop. ZREM/HDEL share
// the chunk size.
const DELETE_CHUNK = 500

export async function dropEventKeyspace(
  opts: DropOptions,
): Promise<DropOutcome> {
  const { redis, db, nowMs } = opts
  // One snapshot serves both the gate and the deletion: the gate classifies
  // exactly the keys this run removes, and anything a concurrent writer
  // lands afterwards survives until a future run verifies it. A fresh
  // re-sweep here would delete keys the gate never saw — dualWrite's legs
  // run concurrently and request-path writers bound or swallow the pg
  // mirror (venue claim, cid write-back), so a late redis key may have no
  // pg twin yet. The two containers get the same treatment member-wise:
  // their members are captured before the gate runs and removed by ZREM/
  // HDEL from that capture (redis deletes an emptied key itself) — an
  // UNLINK of the whole key would destroy a venue claim or index entry
  // that landed after the gate's read, unverified.
  const orderMembers = await redis.zRange(ORDER_KEY, 0, -1)
  const presenceFields = await redis.hKeys(VENUE_PRESENCE_KEY)
  const sweep = await sweepKeyspace(redis, AUDITED_PREFIXES, AUDITED_SINGLES)
  const report = await verifyStoreParity({
    redis,
    db,
    nowMs,
    sweep,
    presenceFields,
  })
  const waived = opts.force && report.events.pgRows > 0
  if (!report.safeToCutOver && !waived) return { kind: 'refused', report }

  const plan: DropPlan = {
    events: sweep.buckets.get(EVENT_PREFIX)?.size ?? 0,
    extras: sweep.buckets.get(EXTRAS_PREFIX)?.size ?? 0,
    orderMembers: orderMembers.length,
    presenceFields: presenceFields.length,
  }
  if (!opts.confirm) return { kind: 'dry-run', report, plan }

  const eventKeys = [...(sweep.buckets.get(EVENT_PREFIX) ?? [])].map(eventKey)
  const extrasKeys = [...(sweep.buckets.get(EXTRAS_PREFIX) ?? [])].map(
    extrasKeyOfId,
  )
  const keys = [...eventKeys, ...extrasKeys]

  const deleted: DropDeleted = { keys: 0, orderMembers: 0, presenceFields: 0 }
  for (let start = 0; start < keys.length; start += DELETE_CHUNK) {
    deleted.keys += await redis.unlink(keys.slice(start, start + DELETE_CHUNK))
  }
  for (let start = 0; start < orderMembers.length; start += DELETE_CHUNK) {
    deleted.orderMembers += await redis.zRem(
      ORDER_KEY,
      orderMembers.slice(start, start + DELETE_CHUNK),
    )
  }
  for (let start = 0; start < presenceFields.length; start += DELETE_CHUNK) {
    deleted.presenceFields += await redis.hDel(
      VENUE_PRESENCE_KEY,
      presenceFields.slice(start, start + DELETE_CHUNK),
    )
  }
  return { kind: 'dropped', report, plan, deleted }
}
