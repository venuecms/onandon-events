// Minimal in-memory stand-in for the subset of the `redis` client that
// src/lib/events/store.ts uses. It lets tests exercise the real redis code path
// (pipelines, disjoint keys, read-time joins) without a live server.

type ZMember = { value: string; score: number }

// Equal scores order by member, and redis compares the raw bytes — not a
// locale collation. The feed index's keyset pagination depends on that order
// matching compareKeys in src/lib/events/page.ts, which uses the same plain
// string comparison, so the fake has to as well.
function byMember(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function asArray<T>(v: T | T[]): T[] {
  return Array.isArray(v) ? v : [v]
}

// Enough of redis's glob syntax for the store's SCAN patterns, which are all
// `<literal prefix>*`.
function globMatch(key: string, pattern: string): boolean {
  if (!pattern.includes('*')) return key === pattern
  const [head, ...rest] = pattern.split('*')
  if (!key.startsWith(head)) return false
  let at = head.length
  for (let i = 0; i < rest.length; i++) {
    const part = rest[i]
    if (part === '') continue
    const found = key.indexOf(part, at)
    if (found === -1) return false
    at = found + part.length
  }
  const tail = rest[rest.length - 1]
  return tail === '' || key.endsWith(tail)
}

class Pipeline {
  private readonly ops: Array<() => unknown> = []
  constructor(private readonly db: FakeRedis) {}

  // NX mirrors the real multi: the reply slot is 'OK' or null, which the
  // extras-key migration counts to report how many legacy keys moved.
  set(key: string, value: string, options?: { condition?: 'NX' }) {
    this.ops.push(() => {
      if (options?.condition === 'NX' && this.db.rawGet(key) !== null) {
        return null
      }
      this.db.setSync(key, value)
      return 'OK'
    })
    return this
  }
  del(key: string | string[]) {
    this.ops.push(() => {
      for (const k of asArray(key)) this.db.delSync(k)
    })
    return this
  }
  // The real client takes a single member or an array for these; store.ts
  // batches an entire chunk's index diff into one variadic command per key, so
  // the fake has to honour both forms or the batched writes silently no-op.
  zAdd(key: string, member: ZMember | ZMember[]) {
    this.ops.push(() => {
      for (const m of asArray(member)) this.db.zAddSync(key, m)
    })
    return this
  }
  zRem(key: string, value: string | string[]) {
    this.ops.push(() => {
      for (const v of asArray(value)) this.db.zRemSync(key, v)
    })
    return this
  }
  zRemRangeByRank(key: string, start: number, stop: number) {
    this.ops.push(() => void this.db.zRemRangeByRankSync(key, start, stop))
    return this
  }
  sAdd(key: string, member: string | string[]) {
    this.ops.push(() => {
      for (const m of asArray(member)) this.db.sAddSync(key, m)
    })
    return this
  }
  sRem(key: string, member: string | string[]) {
    this.ops.push(() => {
      for (const m of asArray(member)) this.db.sRemSync(key, m)
    })
    return this
  }
  hSet(key: string, field: string, value: string) {
    this.ops.push(() => void this.db.hSet(key, field, value))
    return this
  }
  // The rate limiter's one round trip: the count it reads is this pipeline's
  // first reply slot, so the two commands have to queue in order.
  incr(key: string) {
    this.ops.push(() => this.db.incrSync(key))
    return this
  }
  pExpire(key: string, ms: number) {
    this.ops.push(() => this.db.pExpireSync(key, ms))
    return this
  }
  hDel(key: string, field: string | string[]) {
    this.ops.push(() => void this.db.hDel(key, field))
    return this
  }
  // Matches the real multi: one reply slot per queued command, in order.
  async exec() {
    return this.ops.map((op) => op() ?? null)
  }
}

export class FakeRedis {
  private strings = new Map<string, string>()
  private zsets = new Map<string, Map<string, number>>()
  private sets = new Map<string, Set<string>>()
  private hashes = new Map<string, Map<string, string>>()
  private ttls = new Map<string, number>()

  // What a health check calls, and the cheapest command that proves a live
  // connection rather than a reachable socket.
  async ping(): Promise<string> {
    return 'PONG'
  }
  // Event/extras loads mGet many keys at once; the returned array is
  // position-aligned with the input, with null for missing keys.
  async mGet(keys: string[]): Promise<(string | null)[]> {
    return keys.map((k) => this.strings.get(k) ?? null)
  }
  async get(key: string): Promise<string | null> {
    return this.strings.get(key) ?? null
  }
  // setEventCid's existence probe; the real client replies with the count of
  // keys that exist.
  async exists(key: string): Promise<number> {
    return this.strings.has(key) ? 1 : 0
  }
  // Mirrors the real client's SET options object; NX makes the call a no-op
  // (returning null) when the key already exists, which is what the ingest
  // lease relies on.
  async set(
    key: string,
    value: string,
    options?: {
      condition?: 'NX'
      expiration?: { type: 'PX'; value: number }
    },
  ): Promise<string | null> {
    if (options?.condition === 'NX' && this.strings.has(key)) return null
    this.setSync(key, value)
    return 'OK'
  }
  async incr(key: string): Promise<number> {
    return this.incrSync(key)
  }
  async pExpire(key: string, ms: number): Promise<boolean> {
    return this.pExpireSync(key, ms)
  }
  /** The ttl a key was last given, for a test that asserts it got one. */
  ttlOf(key: string): number | undefined {
    return this.ttls.get(key)
  }
  async del(key: string | string[]): Promise<number> {
    let removed = 0
    for (const k of asArray(key)) removed += this.delSync(k)
    return removed
  }
  async unlink(key: string | string[]): Promise<number> {
    return this.del(key)
  }
  // Cursor-paged key scan. Pages deliberately: the text-index migration must
  // keep calling until the cursor comes back '0', and a one-shot fake would
  // hide a migration that only ever clears its first page.
  private scanSnapshot: string[] | null = null
  async scan(
    cursor: string,
    options?: { MATCH?: string; COUNT?: number },
  ): Promise<{ cursor: string; keys: string[] }> {
    // Snapshot the keyspace when a walk starts and page through that, rather
    // than re-deriving positions from a live list: callers unlink as they go,
    // so an index into a shrinking list skips whole pages. Real SCAN's cursor
    // guarantees coverage of keys present throughout the walk; the snapshot is
    // a simpler model of the same promise.
    if (cursor === '0' || this.scanSnapshot === null) {
      const all = [
        ...this.strings.keys(),
        ...this.zsets.keys(),
        ...this.sets.keys(),
        ...this.hashes.keys(),
      ]
      const match = options?.MATCH
      this.scanSnapshot = match ? all.filter((k) => globMatch(k, match)) : all
    }
    const from = Number(cursor) || 0
    const size = options?.COUNT ?? 10
    const page = this.scanSnapshot.slice(from, from + size)
    const done = from + size >= this.scanSnapshot.length
    if (done) this.scanSnapshot = null
    return { cursor: done ? '0' : String(from + size), keys: page }
  }
  async zAdd(key: string, member: ZMember | ZMember[]): Promise<number> {
    let added = 0
    for (const m of asArray(member)) added += this.zAddSync(key, m)
    return added
  }
  async zRem(key: string, value: string | string[]): Promise<number> {
    let removed = 0
    for (const v of asArray(value)) removed += this.zRemSync(key, v)
    return removed
  }
  async zCard(key: string): Promise<number> {
    return this.zsets.get(key)?.size ?? 0
  }
  // Positional like the real client: one slot per requested member, null for
  // the ones the sorted set doesn't hold.
  async zmScore(key: string, members: string[]): Promise<Array<number | null>> {
    const z = this.zsets.get(key)
    return members.map((m) => z?.get(m) ?? null)
  }
  // Supports the '-inf' / '(score' (exclusive) bound forms and the LIMIT
  // option store.ts uses.
  async zRangeByScore(
    key: string,
    min: number | string,
    max: number | string,
    opts?: { LIMIT?: { offset: number; count: number } },
  ): Promise<string[]> {
    const z = this.zsets.get(key)
    if (!z) return []
    const parse = (
      bound: number | string,
    ): { value: number; exclusive: boolean } => {
      if (typeof bound === 'number') return { value: bound, exclusive: false }
      if (bound === '-inf')
        return { value: Number.NEGATIVE_INFINITY, exclusive: false }
      if (bound === '+inf')
        return { value: Number.POSITIVE_INFINITY, exclusive: false }
      if (bound.startsWith('('))
        return { value: Number(bound.slice(1)), exclusive: true }
      return { value: Number(bound), exclusive: false }
    }
    const lo = parse(min)
    const hi = parse(max)
    const members = [...z.entries()]
      .filter(
        ([, score]) =>
          (lo.exclusive ? score > lo.value : score >= lo.value) &&
          (hi.exclusive ? score < hi.value : score <= hi.value),
      )
      .sort((a, b) => a[1] - b[1] || byMember(a[0], b[0]))
      .map((e) => e[0])
    if (!opts?.LIMIT) return members
    return members.slice(
      opts.LIMIT.offset,
      opts.LIMIT.offset + opts.LIMIT.count,
    )
  }
  // The WITHSCORES form of the range above: the feed page needs each member's
  // score to build its next cursor, so it reads them in the same round trip.
  async zRangeByScoreWithScores(
    key: string,
    min: number | string,
    max: number | string,
    opts?: { LIMIT?: { offset: number; count: number } },
  ): Promise<ZMember[]> {
    const z = this.zsets.get(key)
    if (!z) return []
    const members = await this.zRangeByScore(key, min, max, opts)
    return members.map((value) => ({ value, score: z.get(value) ?? 0 }))
  }
  async zRangeWithScores(
    key: string,
    start: number,
    stop: number,
    opts?: { REV?: boolean },
  ): Promise<ZMember[]> {
    const z = this.zsets.get(key)
    if (!z) return []
    const members = await this.zRange(key, start, stop, opts)
    return members.map((value) => ({ value, score: z.get(value) ?? 0 }))
  }
  async zRange(
    key: string,
    start: number,
    stop: number,
    opts?: { REV?: boolean },
  ): Promise<string[]> {
    const z = this.zsets.get(key)
    if (!z) return []
    const members = [...z.entries()]
      .sort((a, b) => a[1] - b[1] || byMember(a[0], b[0]))
      .map((e) => e[0])
    if (opts?.REV) members.reverse()
    const len = members.length
    const s = start < 0 ? Math.max(len + start, 0) : start
    // Same empty-range rule as zRemRangeByRankSync: a resolved `stop` below
    // `start` selects nothing.
    const e = Math.min(stop < 0 ? len + stop : stop, len - 1)
    if (e < s) return []
    return members.slice(s, e + 1)
  }
  async zRemRangeByScore(
    key: string,
    min: number | string,
    max: number | string,
  ): Promise<number> {
    const members = await this.zRangeByScore(key, min, max)
    let removed = 0
    for (const m of members) removed += this.zRemSync(key, m)
    return removed
  }
  async sAdd(key: string, member: string | string[]): Promise<number> {
    const members = Array.isArray(member) ? member : [member]
    let added = 0
    for (const m of members) added += this.sAddSync(key, m)
    return added
  }
  async sRem(key: string, member: string | string[]): Promise<number> {
    let removed = 0
    for (const m of asArray(member)) removed += this.sRemSync(key, m)
    return removed
  }
  async sCard(key: string): Promise<number> {
    return this.sets.get(key)?.size ?? 0
  }
  async sMembers(key: string): Promise<string[]> {
    return [...(this.sets.get(key) ?? [])]
  }
  async sInter(keys: string[]): Promise<string[]> {
    if (!keys.length) return []
    const [first, ...rest] = keys
    return [...(this.sets.get(first) ?? [])].filter((m) =>
      rest.every((k) => this.sets.get(k)?.has(m) ?? false),
    )
  }
  async sUnion(keys: string[]): Promise<string[]> {
    const out = new Set<string>()
    for (const k of keys) {
      for (const m of this.sets.get(k) ?? []) out.add(m)
    }
    return [...out]
  }
  async hSet(key: string, field: string, value: string): Promise<number> {
    let h = this.hashes.get(key)
    if (!h) {
      h = new Map()
      this.hashes.set(key, h)
    }
    const isNew = h.has(field) ? 0 : 1
    h.set(field, value)
    return isNew
  }
  // Matches the v6 client: yields BATCHES of keys, one per SCAN round trip.
  // One batch of every match is enough for tests; glob support is limited to
  // the trailing-* patterns the store actually uses.
  async *scanIterator(options?: {
    MATCH?: string
    COUNT?: number
  }): AsyncGenerator<string[]> {
    const match = options?.MATCH
    const prefix = match?.endsWith('*') ? match.slice(0, -1) : undefined
    const keys = [...this.strings.keys()].filter((k) =>
      prefix !== undefined ? k.startsWith(prefix) : match ? k === match : true,
    )
    yield keys
  }
  async hGet(key: string, field: string): Promise<string | null> {
    return this.hashes.get(key)?.get(field) ?? null
  }
  // Positional like the real client: one slot per requested field, null for
  // the ones the hash doesn't hold.
  async hmGet(key: string, fields: string[]): Promise<Array<string | null>> {
    const h = this.hashes.get(key)
    return fields.map((f) => h?.get(f) ?? null)
  }
  async hDel(key: string, field: string | string[]): Promise<number> {
    const h = this.hashes.get(key)
    if (!h) return 0
    let removed = 0
    for (const f of asArray(field)) if (h.delete(f)) removed++
    return removed
  }
  async hKeys(key: string): Promise<string[]> {
    return [...(this.hashes.get(key)?.keys() ?? [])]
  }
  async hGetAll(key: string): Promise<Record<string, string>> {
    return Object.fromEntries(this.hashes.get(key) ?? [])
  }
  multi(): Pipeline {
    return new Pipeline(this)
  }

  // Synchronous primitives shared by the direct API and the pipeline.
  setSync(key: string, value: string): void {
    this.strings.set(key, value)
  }
  incrSync(key: string): number {
    const next = Number(this.strings.get(key) ?? '0') + 1
    this.setSync(key, String(next))
    return next
  }
  // Recorded, not acted on: nothing here expires. Every caller keys the window
  // or the lease it belongs to, so a test moves on by using the next key
  // rather than by waiting — and `ttlOf` is how it asserts the key would go.
  pExpireSync(key: string, ms: number): boolean {
    if (!this.strings.has(key)) return false
    this.ttls.set(key, ms)
    return true
  }
  // Counts a removal from ANY type map, like the real DEL/UNLINK reply — a
  // key holds one type at a time, so the result stays 0 or 1 per key.
  delSync(key: string): number {
    let removed = 0
    this.ttls.delete(key)
    if (this.strings.delete(key)) removed = 1
    if (this.zsets.delete(key)) removed = 1
    if (this.sets.delete(key)) removed = 1
    if (this.hashes.delete(key)) removed = 1
    return removed
  }
  zAddSync(key: string, { value, score }: ZMember): number {
    let z = this.zsets.get(key)
    if (!z) {
      z = new Map()
      this.zsets.set(key, z)
    }
    const isNew = z.has(value) ? 0 : 1
    z.set(value, score)
    return isNew
  }
  zRemSync(key: string, value: string): number {
    return this.zsets.get(key)?.delete(value) ? 1 : 0
  }
  zRemRangeByRankSync(key: string, start: number, stop: number): number {
    const z = this.zsets.get(key)
    if (!z) return 0
    const members = [...z.entries()]
      .sort((a, b) => a[1] - b[1] || byMember(a[0], b[0]))
      .map((e) => e[0])
    const len = members.length
    const s = start < 0 ? Math.max(len + start, 0) : start
    // A negative `stop` that resolves below `start` is an EMPTY range in
    // redis, not a slice from the front. Taking members.slice(s, e + 1) with
    // a negative `e + 1` counted back from the end instead, which turned the
    // capacity cap's `ZREMRANGEBYRANK key 0 -(N+1)` into a trim to N/2 on
    // every write below the cap.
    const e = Math.min(stop < 0 ? len + stop : stop, len - 1)
    if (e < s) return 0
    let removed = 0
    for (const m of members.slice(s, e + 1)) removed += this.zRemSync(key, m)
    return removed
  }
  sAddSync(key: string, member: string): number {
    let s = this.sets.get(key)
    if (!s) {
      s = new Set()
      this.sets.set(key, s)
    }
    const isNew = s.has(member) ? 0 : 1
    s.add(member)
    return isNew
  }
  sRemSync(key: string, member: string): number {
    return this.sets.get(key)?.delete(member) ? 1 : 0
  }

  // Test-only escape hatch for asserting on the raw stored bytes.
  rawGet(key: string): string | null {
    return this.strings.get(key) ?? null
  }
  // Test-only: a set's members, or null when the key does not exist at all —
  // the distinction the text-index migration is asserted on (an emptied set
  // and an unlinked key are not the same reclaim).
  rawMembers(key: string): string[] | null {
    const s = this.sets.get(key)
    return s ? [...s] : null
  }
}
