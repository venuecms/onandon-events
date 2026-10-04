/**
 * Minimal key-value contract for auth storage (OAuth state, OAuth sessions,
 * app sessions). Narrow on purpose so it can be backed by Redis in
 * production and a Map in tests/local dev.
 */
export interface AuthKv {
  get: (key: string) => Promise<string | null>
  /** @param ttlSeconds expire the key after this many seconds */
  set: (key: string, value: string, ttlSeconds?: number) => Promise<void>
  del: (key: string) => Promise<void>
}

const SWEEP_EVERY_N_WRITES = 50

export class InMemoryAuthKv implements AuthKv {
  private entries = new Map<string, { value: string; expiresAt?: number }>()
  private writesSinceSweep = 0

  constructor(private readonly now: () => number = () => Date.now()) {}

  /**
   * Expired entries are normally dropped on read, but keys that are never
   * read again (abandoned OAuth states) would leak — sweep periodically.
   */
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
