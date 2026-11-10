// VEN-1096: the two properties the React layer has to have.
//
// The first is ordinary: inside the provider, components render the provided
// language. The second is the one that shaped the design — a component outside
// the provider renders English instead of throwing. That is what keeps
// translation from becoming a data dependency: the page skeletons are asserted
// by rendering them with `react-dom/server` and nothing else, and several
// component suites deliberately stand their subject up alone. Reading the
// locale through `useQuery` here (an earlier cut of this) made every one of
// them fail with "No QueryClient set".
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
