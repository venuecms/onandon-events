import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  ACTIVITY_COLUMN_MEDIA,
  activityColumnStatus,
  shouldFetchActivityColumn,
} from './column'

describe('shouldFetchActivityColumn', () => {
  it('fetches only for a column that is open and on screen', () => {
    expect(shouldFetchActivityColumn(false, true)).toBe(true)
  })

  it('does not fetch below the breakpoint, where CSS hides the column', () => {
    // The landing page's dominant device. Without this the SSR waste VEN-978
    // removes just reappears as a client request competing with hydration,
    // for a column a phone never paints.
    expect(shouldFetchActivityColumn(false, false)).toBe(false)
  })

  it('does not fetch for a column the viewer closed', () => {
    expect(shouldFetchActivityColumn(true, true)).toBe(false)
    expect(shouldFetchActivityColumn(true, false)).toBe(false)
  })

  it('does not fetch while either answer is still unknown', () => {
    // Both are null during SSR and on the first client render — the state the
    // page hydrates through. Treating unknown as "go" would put the read back
    // on the critical path from the other side.
    expect(shouldFetchActivityColumn(null, true)).toBe(false)
    expect(shouldFetchActivityColumn(false, null)).toBe(false)
    expect(shouldFetchActivityColumn(null, null)).toBe(false)
  })
})

describe('activityColumnStatus', () => {
  const payload = (items: number, degraded = false) => ({
    items: Array.from({ length: items }, (_, i) => i),
    degraded,
  })
  // The column open — every case below is about an aside the viewer can see.
  const open = (pending: boolean, p?: ReturnType<typeof payload>) =>
    activityColumnStatus(false, pending, p)

  it('announces the wait', () => {
    expect(open(true)).toBe('Loading activity…')
    // Pending ahead of any payload argument. The one caller never pairs the
    // two (its `pending` requires `data === undefined`), so this is only
    // settling the precedence rather than describing a reachable state.
    expect(open(true, payload(3))).toBe('Loading activity…')
  })

  it('announces each outcome in different words from the wait', () => {
    // A polite region that goes back to empty announces nothing, so a reader
    // told "Loading activity…" would never learn how it went. Every settled
    // state has to say something, and something different.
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
    // "Activity loaded." alone would be unchanged text on a refetch, and
    // unchanged text is not announced.
    expect(open(false, payload(1))).toBe('Activity loaded, 1 item.')
    expect(open(false, payload(4))).toBe('Activity loaded, 4 items.')
  })

  it('says a failure failed, which the visible swap does silently', () => {
    expect(open(false, payload(0, true))).toBe('Activity couldn’t be loaded.')
  })

  it('stays quiet about a column the viewer collapsed', () => {
    // The signed-in column always has a payload in hand, so without this the
    // region would count a list that is not in the document — the aside holds
    // only the "Show activity" button.
    expect(activityColumnStatus(true, false, payload(12))).toBe('')
  })

  it('stays quiet before the preference is known, and with nothing fetched', () => {
    // A live region that opens by announcing an idle page is noise.
    expect(activityColumnStatus(null, false, payload(12))).toBe('')
    expect(open(false, undefined)).toBe('')
  })
})

describe('ACTIVITY_COLUMN_MEDIA', () => {
  // The gate and the stylesheet have to name the same breakpoint. Neither can
  // see the other at runtime, so a class edit that moved the column to `xl`
  // would leave a column painted with nothing in it (or, the other way, a
  // fetch paid on a screen that hides it). These two reads are what notice.
  it('is the breakpoint the aside is actually hidden below', () => {
    // The aside is the shared ActivityAside since VEN-1037 — one shell for
    // the landing page's column and the event page's account column.
    const source = readFileSync(
      resolve(__dirname, '..', '..', 'components', 'activity-aside.tsx'),
      'utf8',
    )
    const aside = source.match(/<aside className="hidden (\w+):block"/)
    expect(aside?.[1]).toBe('lg')
  })

  it('is the width Tailwind gives that breakpoint', () => {
    const require = createRequire(import.meta.url)
    const theme = readFileSync(require.resolve('tailwindcss/theme.css'), 'utf8')
    const lg = theme.match(/--breakpoint-lg:\s*([^;]+);/)?.[1].trim()
    expect(lg).toBeTruthy()
    expect(ACTIVITY_COLUMN_MEDIA).toBe(`(min-width: ${lg})`)
  })

  it('reads the breakpoint from Tailwind because the app does not move it', () => {
    // The check above is only the source of truth while styles.css leaves
    // `lg` alone; an override there would make it compare the constant
    // against a width the app no longer uses.
    const styles = readFileSync(
      resolve(__dirname, '..', '..', 'styles.css'),
      'utf8',
    )
    expect(styles).not.toContain('--breakpoint-lg')
  })
})
