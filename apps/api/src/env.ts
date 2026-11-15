import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

// Local dev loads `.env` itself. apps/web never had to: Vite merges one into
// `process.env` before the app's modules run, and the backend inherited that
// for free. This service has no bundler, so the entries call this first.
//
// `process.loadEnvFile` leaves an already-set variable alone, which is the
// precedence a deployment needs — a platform's real environment must win over
// a file that happened to ship in the image.

const DEFAULT_FILES = ['.env.local', '.env']

export interface LoadEnvOptions {
  cwd?: string
  files?: Array<string>
}

/** The files that were read, in the order they were applied. */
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
