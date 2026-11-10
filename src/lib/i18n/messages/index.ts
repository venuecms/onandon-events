// Every catalog, by locale.
//
// Statically imported rather than lazily fetched per locale. The server has to
// have the viewer's catalog *before* it renders — a dynamic import would make
// the whole document await a chunk, or flash English until it landed, which is
// the problem a server-resolved locale exists to avoid.
//
// That reasoning is sound for the server and not for the client, which knows
// its locale from the dehydrated `['locale']` entry and can only ever use one
// catalog. Measured on a production build at the end of VEN-1096, with all
// five catalogs wired up: they land in `assets/context-*.js`, which is
// `modulepreload`ed on first paint for every route — 159,725 bytes raw /
// 46,088 gzip, of which roughly 70 KB raw and 16 KB gzip is the four catalogs
// the viewer's language can never select. So about a third of that chunk's
// compressed weight is dead copy on every first visit.
//
// Left as it is here deliberately, and not because it does not matter. Fixing
// it means changing how the client *gets* a catalog — a per-locale chunk
// awaited before hydration, or the active catalog serialized into the document
// the way the query state already is — and both touch the hydration path and
// cost `CATALOGS[locale][key]` its compile-time guarantee. That is its own
// change with its own verification, not a rider on the one that put the copy
// on the page. The number above is here so whoever picks it up starts from a
// measurement rather than a guess.
//
// Note the per-route split the earlier revision of this comment suggested is
// the wrong axis: the shell, the nav and the footer are on every route, and
// the body keys are already route-shaped. Per-locale is where the dead weight
// is.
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
