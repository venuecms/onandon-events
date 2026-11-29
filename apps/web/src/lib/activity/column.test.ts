import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { defaultTranslator as t } from '#/lib/i18n/translate'
import { ACTIVITY_COLUMN_ASIDE } from '#/lib/layout'
import {
  ACTIVITY_COLUMN_MEDIA,
  activityColumnStatus,
  shouldFetchActivityColumn,
} from './column'

describe('shouldFetchActivityColumn', () => {
  it('fetches for a column that is on screen', () => {
    expect(shouldFetchActivityColumn(true)).toBe(true)
  })

  it('does not fetch below the breakpoint, where CSS hides the column', () => {
    expect(shouldFetchActivityColumn(false)).toBe(false)
  })

  it('does not fetch while the viewport is still unknown', () => {
    expect(shouldFetchActivityColumn(null)).toBe(false)
  })
})

describe('activityColumnStatus', () => {
  const payload = (items: number, degraded = false) => ({
    items: Array.from({ length: items }, (_, i) => i),
    degraded,
  })
  const open = (pending: boolean, p?: ReturnType<typeof payload>) =>
    activityColumnStatus(t, pending, p)

  it('announces the wait', () => {
    expect(open(true)).toBe('Loading activity…')
    expect(open(true, payload(3))).toBe('Loading activity…')
  })

  it('announces each outcome in different words from the wait', () => {
    const waiting = open(true)
    for (const settled of [
      open(false, payload(0)),
      open(false, payload(4)),
      open(false, payload(0, true)),
    ]) {
      expect(settled).not.toBe('')
      expect(settled).not.toBe(waiting)
    }
  })

  it('counts, so two successive reads do not read the same', () => {
    expect(open(false, payload(1))).toBe('Activity loaded, 1 item.')
    expect(open(false, payload(4))).toBe('Activity loaded, 4 items.')
  })

  it('says a failure failed, which the visible swap does silently', () => {
    expect(open(false, payload(0, true))).toBe('Activity couldn’t be loaded.')
  })

  it('stays quiet with nothing fetched', () => {
    expect(open(false, undefined)).toBe('')
  })
})

describe('ACTIVITY_COLUMN_MEDIA', () => {
  it('is the breakpoint the aside is actually hidden below', () => {
    expect(ACTIVITY_COLUMN_ASIDE.match(/^hidden (\w+):block$/)?.[1]).toBe('lg')
    const source = readFileSync(
      resolve(__dirname, '..', '..', 'components', 'activity-column.tsx'),
      'utf8',
    )
    expect(source).toContain('<aside className={ACTIVITY_COLUMN_ASIDE}>')
  })

  it('is the width Tailwind gives that breakpoint', () => {
    const require = createRequire(import.meta.url)
    const theme = readFileSync(require.resolve('tailwindcss/theme.css'), 'utf8')
    const lg = theme.match(/--breakpoint-lg:\s*([^;]+);/)?.[1].trim()
    expect(lg).toBeTruthy()
    expect(ACTIVITY_COLUMN_MEDIA).toBe(`(min-width: ${lg})`)
  })

  it('reads the breakpoint from Tailwind because the app does not move it', () => {
    const styles = readFileSync(
      resolve(__dirname, '..', '..', 'styles.css'),
      'utf8',
    )
    expect(styles).not.toContain('--breakpoint-lg')
  })
})
