import { describe, expect, it, vi } from 'vitest'
import { hopefulWrite } from './optimistic'

describe('hopefulWrite (VEN-1047)', () => {
  it('paints the hope before the server answers, and clears it after', async () => {
    const paints: Array<string | null> = []
    let settle: (value: string) => void = () => {}
    const submit = new Promise<string>((resolve) => {
      settle = resolve
    })

    const done = hopefulWrite({
      next: 'on',
      paint: (v) => paints.push(v),
      submit: () => submit,
      confirm: () => undefined,
    })

    // The hope painted synchronously, before the write settled.
    expect(paints).toEqual(['on'])
    settle('on')
    await expect(done).resolves.toEqual({ ok: true, value: 'on' })
    expect(paints).toEqual(['on', null])
  })

  it('commits the server value, not the hope, exactly once on success', async () => {
    const confirm = vi.fn<(v: string) => void>()
    const result = await hopefulWrite({
      next: 'on',
      paint: () => undefined,
      submit: () => Promise.resolve('other'),
      confirm,
    })
    expect(result).toEqual({ ok: true, value: 'other' })
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm).toHaveBeenCalledWith('other')
  })

  it('clears the hope and leaves shared state untouched on failure', async () => {
    // The failed write's outcome is unknown; asserting the click-time
    // snapshot into shared state could overwrite newer truth (VEN-845), so
    // the contract is: no confirm call, hope cleared, verdict ok: false.
    const paints: Array<string | null> = []
    const confirm = vi.fn<(v: string) => void>()
    const result = await hopefulWrite({
      next: 'on',
      paint: (v) => paints.push(v),
      submit: () => Promise.reject(new Error('pds down')),
      confirm,
    })
    expect(result).toEqual({ ok: false })
    expect(paints).toEqual(['on', null])
    expect(confirm).not.toHaveBeenCalled()
  })

  it('clears the hope even when the confirm commit throws', async () => {
    // A throwing commit propagates (the write landed — reporting ok: false
    // would skip the caller's invalidations for a real record), but the
    // hope must already be gone so the control is not left painting it.
    const paints: Array<string | null> = []
    await expect(
      hopefulWrite({
        next: 'on',
        paint: (v) => paints.push(v),
        submit: () => Promise.resolve('on'),
        confirm: () => {
          throw new Error('cache gone')
        },
      }),
    ).rejects.toThrow('cache gone')
    expect(paints).toEqual(['on', null])
  })
})
