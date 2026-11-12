import { describe, expect, it } from 'vitest'

describe('@atoll/api-client', () => {
  it('resolves the entry point its exports map declares', async () => {
    await expect(import('./index')).resolves.toBeDefined()
  })
})
