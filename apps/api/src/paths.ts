import { resolve } from 'node:path'

/** This package, and the directory a deploy's build command runs in. */
export const PACKAGE_DIR = resolve(import.meta.dirname, '..')

/** The workspace root, which is where `supabase/` lives. */
export const WORKDIR = resolve(PACKAGE_DIR, '../..')
