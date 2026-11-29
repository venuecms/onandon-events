import { resolve } from 'node:path'

export const PACKAGE_DIR = resolve(import.meta.dirname, '..')

/** Where `supabase/` lives. */
export const WORKDIR = resolve(PACKAGE_DIR, '../..')
