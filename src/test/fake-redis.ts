// Minimal in-memory stand-in for the subset of the `redis` client that
// src/lib/events/store.ts uses. It lets tests exercise the real redis code path
// (pipelines, disjoint keys, read-time joins) without a live server.

type ZMember = { value: string; score: number }

class Pipeline {
  private readonly ops: Array<() => void> = []
  constructor(private readonly db: FakeRedis) {}

  set(key: string, value: string) {
    this.ops.push(() => this.db.setSync(key, value))
    return this
  }
  del(key: string) {
    this.ops.push(() => this.db.delSync(key))
    return this
  }
  zAdd(key: string, member: ZMember) {
    this.ops.push(() => this.db.zAddSync(key, member))
    return this
  }
  zRem(key: string, value: string) {
    this.ops.push(() => this.db.zRemSync(key, value))
    return this
  }
  sAdd(key: string, member: string) {
    this.ops.push(() => this.db.sAddSync(key, member))
    return this
  }
  sRem(key: string, member: string) {
    this.ops.push(() => this.db.sRemSync(key, member))
    return this
  }
  async exec() {
    for (const op of this.ops) op()
    return []
  }
}

export class FakeRedis {
  private strings = new Map<string, string>()
  private zsets = new Map<string, Map<string, number>>()
  private sets = new Map<string, Set<string>>()
  private hashes = new Map<string, Map<string, string>>()

  // Event/extras loads mGet many keys at once; the returned array is
  // position-aligned with the input, with null for missing keys.
  async mGet(keys: string[]): Promise<(string | null)[]> {
    return keys.map((k) => this.strings.get(k) ?? null)
  }
  async get(key: string): Promise<string | null> {
    return this.strings.get(key) ?? null
  }
  async set(key: string, value: string): Promise<string> {
    this.setSync(key, value)
    return 'OK'
  }
  async del(key: string): Promise<number> {
    return this.delSync(key)
  }
  async zAdd(key: string, member: ZMember): Promise<number> {
    return this.zAddSync(key, member)
  }
  async zRem(key: string, value: string): Promise<number> {
    return this.zRemSync(key, value)
  }
  async zCard(key: string): Promise<number> {
    return this.zsets.get(key)?.size ?? 0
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
      .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
      .map((e) => e[0])
    if (!opts?.LIMIT) return members
    return members.slice(
      opts.LIMIT.offset,
      opts.LIMIT.offset + opts.LIMIT.count,
    )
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
      .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
      .map((e) => e[0])
    if (opts?.REV) members.reverse()
    const len = members.length
    const s = start < 0 ? Math.max(len + start, 0) : start
    const e = stop < 0 ? len + stop : stop
    return members.slice(s, e + 1)
  }
  async sAdd(key: string, member: string | string[]): Promise<number> {
    const members = Array.isArray(member) ? member : [member]
    let added = 0
    for (const m of members) added += this.sAddSync(key, m)
    return added
  }
  async sRem(key: string, member: string): Promise<number> {
    return this.sRemSync(key, member)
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
  async hGet(key: string, field: string): Promise<string | null> {
    return this.hashes.get(key)?.get(field) ?? null
  }
  async hDel(key: string, field: string): Promise<number> {
    return this.hashes.get(key)?.delete(field) ? 1 : 0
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
  delSync(key: string): number {
    let removed = 0
    if (this.strings.delete(key)) removed = 1
    this.zsets.delete(key)
    this.sets.delete(key)
    this.hashes.delete(key)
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
}
