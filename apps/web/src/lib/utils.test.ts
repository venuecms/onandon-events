import { describe, expect, it } from 'vitest'
import { cn } from '#/lib/utils'

describe('cn registers this app’s own theme values with tailwind-merge', () => {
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

  it('lets rounded-chip replace another radius', () => {
    expect(cn('rounded-none', 'rounded-chip')).toBe('rounded-chip')
    expect(cn('rounded-chip', 'rounded-none')).toBe('rounded-none')
  })
})
