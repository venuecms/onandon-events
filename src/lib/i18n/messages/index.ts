// Every catalog, by locale.
//
// Statically imported rather than lazily fetched per locale. The catalogs are
// a few KB of strings each and the server has to have the viewer's one *before*
// it renders — a dynamic import would make the whole document await a chunk, or
// flash English until it landed, which is the problem a server-resolved locale
// exists to avoid. If these ever grow enough to matter, the split to make is
// per-route, not per-locale.
//
// `Record<Locale, …>` is what makes a new entry in SUPPORTED_LOCALES a type
// error here until its catalog is written and wired in.

import { de } from './de'
import { en } from './en'
import { es } from './es'
import { sk } from './sk'
import { sv } from './sv'
import type { AnyCatalog } from './catalog'
import type { Locale } from '../locales'

export const CATALOGS: Readonly<Record<Locale, AnyCatalog>> = {
  en,
  sv,
  de,
  es,
  sk,
}

export { en }
export type {
  MessageKey,
  PlainMessageKey,
  LocaleCatalog,
  AnyCatalog,
} from './catalog'
