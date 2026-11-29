import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

// No bundler loads `.env` for this service, so the entries call this first. An already-set
// variable wins over the file.

const DEFAULT_FILES = ['.env.local', '.env']

export interface LoadEnvOptions {
  cwd?: string
  files?: Array<string>
}

export function loadLocalEnv(options: LoadEnvOptions = {}): Array<string> {
  const cwd = options.cwd ?? process.cwd()
  const loaded: Array<string> = []
  for (const file of options.files ?? DEFAULT_FILES) {
    const path = resolve(cwd, file)
    if (!existsSync(path)) continue
    try {
      process.loadEnvFile(path)
      loaded.push(file)
    } catch (error) {
      // A malformed file must not take the process down before it can say so.
      console.error(`could not read ${file}`, error)
    }
  }
  return loaded
}
