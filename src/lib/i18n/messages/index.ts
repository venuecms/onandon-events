// Every catalog, by locale.
//
// Statically imported rather than lazily fetched per locale, because the
// server needs the viewer's catalog before it renders.
//
// That holds for the server, not for the client, which can only ever use one
// catalog. Measured on a production build: all five land in
// `assets/context-*.js`, modulepreloaded on first paint, 46,088 bytes gzip of
// which ~16 KB is the four catalogs the viewer can never select. Splitting
// per-locale — not per-route; the shell is on every route — means changing how
// the client gets a catalog and costs `CATALOGS[locale][key]` its compile-time
// guarantee, so it is its own change.
//
// `Record<Locale, …>` makes a new entry in SUPPORTED_LOCALES a type error here
// until its catalog is wired in.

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
