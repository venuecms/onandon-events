import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createApp } from './app'

const manifest = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as { exports: Record<string, string> }

describe('@atoll/api', () => {
  it('points its exports map at the module this test loads', () => {
    expect(
      fileURLToPath(new URL(`../${manifest.exports['.']}`, import.meta.url)),
    ).toBe(fileURLToPath(new URL('./app.ts', import.meta.url)))
  })
})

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
