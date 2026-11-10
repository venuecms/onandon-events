// The two properties the React layer has to have: inside the provider,
// components render the provided language; outside it they render English
// instead of throwing. The second is what keeps translation from becoming a
// data dependency — several component suites stand their subject up bare.
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LocaleProvider, useLocale, useTranslate } from './context'
import { SUPPORTED_LOCALES } from './locales'

function Subject() {
  const t = useTranslate()
  const locale = useLocale()
  return (
    <p>
      {locale}:{t('nav.saved')}:{t('map.pinEvents', { count: 3 })}
    </p>
  )
}

describe('LocaleProvider', () => {
  it('renders its children in the locale it is given', () => {
    expect(
      renderToStaticMarkup(
        <LocaleProvider locale="sv">
          <Subject />
        </LocaleProvider>,
      ),
    ).toContain('sv:Sparat:3 evenemang')
  })

  it('applies each supported locale', () => {
    const expected: Record<string, string> = {
      en: 'en:Saved:3 events',
      sv: 'sv:Sparat:3 evenemang',
      de: 'de:Gespeichert:3 Veranstaltungen',
      es: 'es:Guardados:3 eventos',
      // `few`, which only Slovak distinguishes.
      sk: 'sk:Uložené:3 podujatia',
    }
    for (const locale of SUPPORTED_LOCALES) {
      expect(
        renderToStaticMarkup(
          <LocaleProvider locale={locale}>
            <Subject />
          </LocaleProvider>,
        ),
        locale,
      ).toContain(expected[locale])
    }
  })
})

describe('a component outside any provider', () => {
  // No provider and, crucially, no QueryClientProvider either.
  it('renders English rather than throwing', () => {
    expect(renderToStaticMarkup(<Subject />)).toContain('en:Saved:3 events')
  })
})
