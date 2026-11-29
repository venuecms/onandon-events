export interface AuthKv {
  get: (key: string) => Promise<string | null>
  set: (key: string, value: string, ttlSeconds?: number) => Promise<void>
  del: (key: string) => Promise<void>
}

const SWEEP_EVERY_N_WRITES = 50

export class InMemoryAuthKv implements AuthKv {
  private entries = new Map<string, { value: string; expiresAt?: number }>()
  private writesSinceSweep = 0
  private readonly now: () => number

  constructor(now: () => number = () => Date.now()) {
    this.now = now
  }

  /** Abandoned OAuth states are never read again, so they'd leak without a sweep. */
  private sweep(): void {
    if (++this.writesSinceSweep < SWEEP_EVERY_N_WRITES) return
    this.writesSinceSweep = 0
    const now = this.now()
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt !== undefined && entry.expiresAt <= now) {
        this.entries.delete(key)
      }
    }
  }

  async get(key: string): Promise<string | null> {
    const entry = this.entries.get(key)
    if (!entry) return null
    if (entry.expiresAt !== undefined && entry.expiresAt <= this.now()) {
      this.entries.delete(key)
      return null
    }
    return entry.value
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    this.sweep()
    this.entries.set(key, {
      value,
      expiresAt:
        ttlSeconds !== undefined ? this.now() + ttlSeconds * 1000 : undefined,
    })
  }

  async del(key: string): Promise<void> {
    this.entries.delete(key)
  }
}

/** Missing reads as undefined; a corrupt entry is deleted. */
export interface JsonStore<TValue> {
  get: (key: string) => Promise<TValue | undefined>
  set: (key: string, value: TValue) => Promise<void>
  del: (key: string) => Promise<void>
}

export function createJsonStore<TValue extends NonNullable<unknown>>(
  kv: AuthKv,
  keyFor: (key: string) => string,
  ttlSeconds: number,
): JsonStore<TValue> {
  return {
    async get(key) {
      const raw = await kv.get(keyFor(key))
      if (raw === null) return undefined
      try {
        return JSON.parse(raw) as TValue
      } catch {
        await kv.del(keyFor(key))
        return undefined
      }
    },
    async set(key, value) {
      await kv.set(keyFor(key), JSON.stringify(value), ttlSeconds)
    },
    async del(key) {
      await kv.del(keyFor(key))
    },
  }
}
