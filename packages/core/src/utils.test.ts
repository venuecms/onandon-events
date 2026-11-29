import { afterEach, describe, expect, it, vi } from 'vitest'
import { detach, setDetachScheduler } from './utils.ts'

afterEach(() => {
  setDetachScheduler(undefined)
})

describe('detach', () => {
  it('keeps the rejection for awaiters while silencing the unhandled path', async () => {
    const failing = Promise.reject(new Error('boom'))
    await expect(detach(failing)).rejects.toThrow('boom')
  })

  it('hands the promise to the host scheduler when one is set', () => {
    const held: Array<Promise<unknown>> = []
    setDetachScheduler((promise) => held.push(promise))
    const work = Promise.resolve(1)
    detach(work)
    expect(held).toEqual([work])
  })

  it('survives a scheduler that throws', async () => {
    setDetachScheduler(() => {
      throw new Error('no request context')
    })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await expect(detach(Promise.resolve('ok'))).resolves.toBe('ok')
    error.mockRestore()
  })
})
