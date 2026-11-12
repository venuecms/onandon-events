import { describe, expect, it } from 'vitest'
import { cn } from '#/lib/utils'

// tailwind-merge only knows the theme keys it ships with, so every value this
// app adds in `@theme inline` has to be registered with it by hand. An
// unregistered one is not merely "not merged" — it is read as a member of
// whichever group its prefix suggests, and then dropped by the next class in
// that group. `text-meta` landed in `text-color` and was deleted by the
// `text-foreground/80` beside it, which is how the activity card's date line
// went on setting at the inherited size while the markup said 10px
// (VEN-1053). Nothing about that is visible in a className.
describe('cn registers this app’s own theme values with tailwind-merge', () => {
  // The two font sizes styles.css adds under names of their own. `text-lg` is
  // redefined rather than added, so tailwind-merge already knows it.
  it.each(['text-meta', 'text-hero'])(
    'keeps %s beside a text colour instead of treating it as one',
    (size) => {
      expect(cn(size, 'text-foreground/80').split(' ')).toEqual([
        size,
        'text-foreground/80',
      ])
    },
  )

  it.each(['text-meta', 'text-hero'])(
    'lets a later font size replace %s',
    (size) => {
      expect(cn(size, 'text-base')).toBe('text-base')
      expect(cn('text-base', size)).toBe(size)
    },
  )

  // The case that first made this necessary (VEN-1030): unregistered,
  // `rounded-chip` and `rounded-none` both survived and the stylesheet's own
  // order decided which applied — square skeleton bars against 3px chips.
  it('lets rounded-chip replace another radius', () => {
    expect(cn('rounded-none', 'rounded-chip')).toBe('rounded-chip')
    expect(cn('rounded-chip', 'rounded-none')).toBe('rounded-none')
  })
})
