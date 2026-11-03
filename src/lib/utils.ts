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
