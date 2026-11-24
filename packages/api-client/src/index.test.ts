import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const manifest = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as { exports: Record<string, string> }

describe('@onandon-events/api-client', () => {
  it('points its exports map at the module this test loads', () => {
    expect(
      fileURLToPath(new URL(`../${manifest.exports['.']}`, import.meta.url)),
    ).toBe(fileURLToPath(new URL('./index.ts', import.meta.url)))
  })

  it('loads that entry point', async () => {
    await expect(import('./index')).resolves.toBeDefined()
  })
})
