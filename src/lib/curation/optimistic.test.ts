import { describe, expect, it, vi } from 'vitest'
import { optimisticWrite } from './optimistic'

describe('optimisticWrite (VEN-1047)', () => {
  it('paints the hoped-for value before the server answers', async () => {
    const painted: string[] = []
    let settle: (value: string) => void = () => {}
    const submit = new Promise<string>((resolve) => {
      settle = resolve
    })

    const done = optimisticWrite({
      current: 'off',
      next: 'on',
      apply: (v) => painted.push(v),
      submit: () => submit,
    })

    // The paint happened synchronously, before the write settled.
    expect(painted).toEqual(['on'])
    settle('on')
    await expect(done).resolves.toEqual({ ok: true, value: 'on' })
    // The confirmed value re-applies: normally a no-op repaint, but it is
    // what reconciles a server that answered something other than `next`.
    expect(painted).toEqual(['on', 'on'])
  })

  it('reconciles to the server value when it differs from the hope', async () => {
    const painted: string[] = []
    const result = await optimisticWrite({
      current: 'off',
      next: 'on',
      apply: (v) => painted.push(v),
      submit: () => Promise.resolve('other'),
    })
    expect(result).toEqual({ ok: true, value: 'other' })
    expect(painted).toEqual(['on', 'other'])
  })

  it('rolls back to the prior value when the write fails', async () => {
    const painted: string[] = []
    const result = await optimisticWrite({
      current: 'off',
      next: 'on',
      apply: (v) => painted.push(v),
      submit: () => Promise.reject(new Error('pds down')),
    })
    expect(result).toEqual({ ok: false })
    expect(painted).toEqual(['on', 'off'])
  })

  it('does not let a throwing apply swallow the rollback contract', async () => {
    // apply throwing is a caller bug, but the submit must still be reported
    // rather than converted into an unhandled rejection.
    const apply = vi
      .fn<(v: string) => void>()
      .mockImplementationOnce(() => undefined)
      .mockImplementationOnce(() => {
        throw new Error('render store gone')
      })
    const result = await optimisticWrite({
      current: 'off',
      next: 'on',
      apply,
      submit: () => Promise.resolve('on'),
    })
    expect(result).toEqual({ ok: false })
  })
})
