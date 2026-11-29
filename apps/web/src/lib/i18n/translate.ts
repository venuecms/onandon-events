import { formatMessage } from './format'
import { DEFAULT_LOCALE } from './locales'
import { CATALOGS, en } from './messages'
import type { Locale } from './locales'
import type { AnyCatalog, MessageKey, PlainMessageKey } from './messages'
import type { Message, ParamsArg } from './message'

export type TranslateArgs<TKey extends MessageKey> = ParamsArg<
  (typeof en)[TKey]
>

export type Translator = <TKey extends MessageKey>(
  key: TKey,
  ...args: TranslateArgs<TKey>
) => string

/** `Object.hasOwn`, not `in`: `in` admits inherited members like `__proto__`. */
function own(catalog: AnyCatalog, key: MessageKey): Message | undefined {
  return Object.hasOwn(catalog, key)
    ? (catalog as Partial<Record<MessageKey, Message>>)[key]
    : undefined
}

/**
 * Whether a key that arrived as data can be translated without params — a key
 * whose message has since grown a placeholder must not render `{name}`.
 */
export function isPlainMessageKey(value: string): value is PlainMessageKey {
  if (!Object.hasOwn(en, value)) return false
  const message = (en as Partial<Record<string, Message>>)[value]
  return typeof message === 'string' && !message.includes('{')
}

export function translate<TKey extends MessageKey>(
  locale: Locale,
  key: TKey,
  ...args: TranslateArgs<TKey>
): string {
  // Through `own`, not indexing: keys arrive as data, and `catalog['__proto__']` is a member.
  const message = own(CATALOGS[locale], key) ?? own(en, key)
  // A stale cached payload can carry a renamed key; showing the key is a bug report.
  if (message === undefined) return String(key)
  const params = args[0] as
    Readonly<Record<string, string | number>> | undefined
  return formatMessage(locale, message, params)
}

export function translatorFor(locale: Locale): Translator {
  return (key, ...args) => translate(locale, key, ...args)
}

export const defaultTranslator: Translator = translatorFor(DEFAULT_LOCALE)
