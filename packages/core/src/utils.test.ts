import { afterEach, describe, expect, it, vi } from 'vitest'
import { background, detach, setKeepAliveScheduler } from './utils.ts'

afterEach(() => {
  setKeepAliveScheduler(undefined)
})

describe('detach', () => {
  it('keeps the rejection for awaiters while silencing the unhandled path', async () => {
    const failing = Promise.reject(new Error('boom'))
    await expect(detach(failing)).rejects.toThrow('boom')
  })

  it('never reaches the keep-alive scheduler', () => {
    const held: Array<Promise<unknown>> = []
    setKeepAliveScheduler((promise) => held.push(promise))
    detach(Promise.resolve(1))
    expect(held).toEqual([])
  })
})

describe('background', () => {
  it('hands the host a promise that cannot reject', async () => {
    const held: Array<Promise<unknown>> = []
    setKeepAliveScheduler((promise) => held.push(promise))
    const work = Promise.reject(new Error('refresh failed'))

    await expect(background(work)).rejects.toThrow('refresh failed')
    expect(held).toHaveLength(1)
    await expect(held[0]).resolves.toBeUndefined()
  })

  it('survives a scheduler that throws', async () => {
    setKeepAliveScheduler(() => {
      throw new Error('no request context')
    })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await expect(background(Promise.resolve('ok'))).resolves.toBe('ok')
    error.mockRestore()
  })
})
