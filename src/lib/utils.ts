import type { ClassValue } from 'clsx'
import { clsx } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// `rounded-chip` is a theme value of ours (`--radius-chip`, VEN-1030), and
// tailwind-merge only knows the keys it ships with. Unregistered, it is
// treated as an unrelated class rather than as a member of the border-radius
// group: `cn('rounded-none', 'rounded-chip')` keeps *both*, and which one
// wins is then decided by their order in the compiled stylesheet rather than
// by the call. That is how the skeleton's chip bars came out square while
// the real chips were 3px — nothing in the markup looked wrong.
const twMerge = extendTailwindMerge({
  extend: { classGroups: { rounded: ['rounded-chip'] } },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

// Marks a promise as having a consumer even on paths that never await it, by
// hanging a no-op rejection handler off a side branch. The original promise
// is returned unchanged, so an await still sees the real rejection. Needed
// whenever work is started eagerly (to overlap round trips) but a sibling's
// failure — an early return, a throw before the gather — can leave it
// unawaited: its eventual rejection would otherwise surface as an unhandled
// rejection and, on the server, take the process down. The `void …catch` is
// load-bearing despite reading like dead code, which is why it has a name.
export function detach<T>(promise: Promise<T>): Promise<T> {
  void promise.catch(() => undefined)
  return promise
}
