import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LanguagePicker } from '#/components/language-picker'
import { LOCALE_NAMES, SUPPORTED_LOCALES } from '#/lib/i18n/locales'
import { SRC } from '#/test/source-scan'

// VEN-1096 review follow-up. The picker announces itself as a radiogroup, and
// an earlier revision implemented none of what that promises: every button
// took its own tab stop and the arrow keys a reader then pressed scrolled the
// page. A broken ARIA contract is worse than no ARIA — the announcement is
// what tells someone the keys should work.
//
// A QueryClientProvider is needed here, unlike in the other component suites
// that stand their subject up bare. Reading a locale needs no query — that is
// the whole point of the context in lib/i18n/context.tsx — but this component
// *writes* one, and `setViewerLocale` goes through the cache so the server's
// answer and the viewer's pick live in the same place.
//
// The keyboard behaviour is asserted against the source, since a static render
// has no focus to move: the contract is "the tab stop roves and there is a
// handler for the arrows", and those are visible in the markup and the module
// respectively.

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
      // `lang` on the option, so a screen reader pronounces "Svenska" as
      // Swedish rather than reading it in the page's language.
      expect(html).toContain(`lang="${locale}"`)
    }
  })

  it('is one tab stop, not five', () => {
    const html = markup()
    // Exactly one radio is reachable by Tab — the checked one. The other four
    // are reached with the arrow keys, which is the radiogroup pattern.
    expect(html.match(/tabindex="0"/g) ?? []).toHaveLength(1)
    expect(html.match(/tabindex="-1"/g) ?? []).toHaveLength(
      SUPPORTED_LOCALES.length - 1,
    )
    // And the one that is reachable is the one that is checked.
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

  // The half a static render cannot show. Asserted on the source rather than
  // skipped: without these the roving tabindex above is a trap — four of the
  // five radios would be unreachable by any key at all.
  it('moves selection with the arrow keys, and stops them scrolling', () => {
    const source = readFileSync(
      join(SRC, 'components', 'language-picker.tsx'),
      'utf8',
    )
    expect(source).toContain('onKeyDown')
    for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp']) {
      expect(source).toContain(`'${key}'`)
    }
    // Home/End, which the pattern also asks for.
    expect(source).toContain("'Home'")
    expect(source).toContain("'End'")
    // The arrows must not also scroll the page.
    expect(source).toContain('preventDefault()')
    // Focus follows selection, or the arrow moves the checked radio out from
    // under the viewer's focus and the next arrow starts over.
    expect(source).toContain('?.focus()')
  })
})
