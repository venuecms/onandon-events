import type { ClassValue } from 'clsx'
import { clsx } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'
import { detach, isObject } from '@onandon/events-core/utils'

export { detach, isObject }

// tailwind-merge only knows the keys it ships with, so every value this app
// adds in `@theme inline` has to be named here. `text-lg` is not in the list
// because styles.css redefines Tailwind's own key rather than adding one.
//
// `rounded-chip` is a theme value of ours (`--radius-chip`, VEN-1030).
// Unregistered, it is treated as an unrelated class rather than as a member
// of the border-radius group: `cn('rounded-none', 'rounded-chip')` keeps
// *both*, and which one wins is then decided by their order in the compiled
// stylesheet rather than by the call. That is how the skeleton's chip bars
// came out square while the real chips were 3px — nothing in the markup
// looked wrong.
//
// `text-meta` and `text-hero` (`--text-meta`/`--text-hero`) fail worse than
// that, because an unregistered `text-*` is not unrelated to anything — it
// reads as a *colour*, and the colour beside it deletes it. `cn('text-meta',
// 'text-foreground/80')` dropped the size outright, leaving the activity
// card's date line at the inherited size while its className said 10px
// (VEN-1053). See src/lib/utils.test.ts.
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      rounded: ['rounded-chip'],
      'font-size': ['text-meta', 'text-hero'],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
