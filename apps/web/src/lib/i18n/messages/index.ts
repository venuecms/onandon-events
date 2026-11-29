// Static rather than per-locale lazy, because the server needs the viewer's
// catalog before it renders.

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
