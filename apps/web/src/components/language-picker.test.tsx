import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LanguagePicker } from '#/components/language-picker'
import { LOCALE_NAMES, SUPPORTED_LOCALES } from '#/lib/i18n/locales'
import { SRC } from '#/test/source-scan'

function markup(): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <LanguagePicker />
    </QueryClientProvider>,
  )
}

describe('the language picker', () => {
  it('names every supported language in that language', () => {
    const html = markup()
    for (const locale of SUPPORTED_LOCALES) {
      expect(html).toContain(LOCALE_NAMES[locale])
      expect(html).toContain(`lang="${locale}"`)
    }
  })

  it('is one tab stop, not five', () => {
    const html = markup()
    expect(html.match(/tabindex="0"/g) ?? []).toHaveLength(1)
    expect(html.match(/tabindex="-1"/g) ?? []).toHaveLength(
      SUPPORTED_LOCALES.length - 1,
    )
    expect(html).toMatch(/aria-checked="true"[^>]*tabindex="0"/)
  })

  it('labels the group, so the radios are five values of one setting', () => {
    const html = markup()
    expect(html).toContain('role="radiogroup"')
    expect(html).toContain('aria-labelledby="language-picker-label"')
    expect(html).toContain('id="language-picker-label"')
    expect(html.match(/role="radio"/g) ?? []).toHaveLength(
      SUPPORTED_LOCALES.length,
    )
  })

  it('moves selection with the arrow keys, and stops them scrolling', () => {
    const source = readFileSync(
      join(SRC, 'components', 'language-picker.tsx'),
      'utf8',
    )
    expect(source).toContain('onKeyDown')
    for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp']) {
      expect(source).toContain(`'${key}'`)
    }
    expect(source).toContain("'Home'")
    expect(source).toContain("'End'")
    expect(source).toContain('preventDefault()')
    expect(source).toContain('?.focus()')
  })
})
