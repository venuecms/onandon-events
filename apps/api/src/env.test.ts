import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadLocalEnv } from './env.ts'

const OWNED = [
  'VEN_1111_FROM_FILE',
  'VEN_1111_ALREADY_SET',
  'VEN_1111_FROM_LOCAL',
]

afterEach(() => {
  for (const name of OWNED) delete process.env[name]
})

function envDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'api-env-'))
  for (const [name, body] of Object.entries(files)) {
    writeFileSync(join(dir, name), body)
  }
  return dir
}

describe('loadLocalEnv', () => {
  it('reads a .env into the process environment', () => {
    const cwd = envDir({ '.env': 'VEN_1111_FROM_FILE=yes\n' })

    expect(loadLocalEnv({ cwd })).toEqual(['.env'])
    expect(process.env.VEN_1111_FROM_FILE).toBe('yes')
  })

  // The precedence a deployment needs: the platform's own environment must
  // outrank a file that happened to ship in the image.
  it('leaves an already-set variable alone', () => {
    process.env.VEN_1111_ALREADY_SET = 'from the environment'
    const cwd = envDir({ '.env': 'VEN_1111_ALREADY_SET=from the file\n' })

    loadLocalEnv({ cwd })

    expect(process.env.VEN_1111_ALREADY_SET).toBe('from the environment')
  })

  it('prefers .env.local, which is the uncommitted one', () => {
    const cwd = envDir({
      '.env.local': 'VEN_1111_FROM_LOCAL=local\n',
      '.env': 'VEN_1111_FROM_LOCAL=shared\nVEN_1111_FROM_FILE=shared\n',
    })

    expect(loadLocalEnv({ cwd })).toEqual(['.env.local', '.env'])
    expect(process.env.VEN_1111_FROM_LOCAL).toBe('local')
    expect(process.env.VEN_1111_FROM_FILE).toBe('shared')
  })

  it('is a no-op when there is no file, which is the deployed case', () => {
    expect(loadLocalEnv({ cwd: envDir({}) })).toEqual([])
  })

  it('reports an unreadable file instead of taking the process down', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const cwd = envDir({})
    mkdirSync(join(cwd, '.env'))

    expect(loadLocalEnv({ cwd })).toEqual([])
    expect(error).toHaveBeenCalled()
  })
})
