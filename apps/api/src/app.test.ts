import { describe, expect, it } from 'vitest'
import { createApp } from './app'

describe('createApp', () => {
  it('answers /health with ok', async () => {
    const response = await createApp().request('/health')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: 'ok' })
  })

  it('answers an unknown path with 404', async () => {
    expect((await createApp().request('/nope')).status).toBe(404)
  })
})
