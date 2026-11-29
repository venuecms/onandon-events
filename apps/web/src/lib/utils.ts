import type { ClassValue } from 'clsx'
import { clsx } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'
import { detach, isObject } from '@onandon/events-core/utils'

export { detach, isObject }

// Every value added in `@theme inline` must be registered here: tailwind-merge
// otherwise misgroups it (an unknown `text-*` reads as a colour and is dropped).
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
