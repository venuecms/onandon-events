import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Markdown } from './markdown'

const html = (source: string) =>
  renderToStaticMarkup(<Markdown source={source} />)

describe('Markdown', () => {
  it('renders nothing at all for empty or blank source', () => {
    expect(html('')).toBe('')
    expect(html('   \n  ')).toBe('')
  })

  it('renders a single newline as a line break, not collapsed prose', () => {
    // The whole reason this component exists: the corpus writes lineup
    // credits one per line, and a renderer that folds them loses the lineup.
    expect(html('Elin Forkelid – sax\nJon Fält – trummor')).toContain(
      'Elin Forkelid – sax<br/>Jon Fält – trummor',
    )
  })

  it('preserves hand indentation', () => {
    // Paired with the parser keeping leading whitespace: without pre-wrap
    // the browser collapses it back out again.
    const markup = html('a\n\tb')
    expect(markup).toContain('pre-wrap')
    expect(markup).toContain('<br/>\tb')
  })

  it('renders a paragraph per blank-line-separated block', () => {
    expect(html('one\n\ntwo').match(/<p[ >]/g)).toHaveLength(2)
  })

  it('renders strong, emphasis and inline code', () => {
    const markup = html('**b** *i* `c`')
    expect(markup).toContain('<strong>b</strong>')
    expect(markup).toContain('<em>i</em>')
    expect(markup).toContain('>c</code>')
  })

  it('renders lists with their markers and ordered start', () => {
    expect(html('- a\n- b')).toContain('<ul')
    const ordered = html('3. a\n4. b')
    expect(ordered).toContain('<ol')
    expect(ordered).toContain('start="3"')
  })

  it('lets a blockquote dim its own text', () => {
    // The type scale sits on the root so a quote's colour is not tied with,
    // and beaten by, a class on every paragraph inside it.
    const markup = html('> q')
    expect(markup).toContain('text-foreground/75')
    expect(markup.match(/text-foreground\/90/g)).toHaveLength(1)
  })

  it('renders a blockquote, a rule and a code block', () => {
    expect(html('> q')).toContain('<blockquote')
    expect(html('---')).toContain('<hr')
    expect(html('```\nx\n```')).toContain('<pre')
  })

  it('starts description headings at h3', () => {
    // The page owns h1 (the event name) and h2 (its sections). A record's own
    // heading must slot under those rather than compete with them.
    expect(html('# top')).toContain('<h3')
    expect(html('## next')).toContain('<h4')
    // Levels past the available depth clamp instead of emitting <h7>.
    expect(html('##### deep')).toContain('<h6')
    expect(html('###### deeper')).toContain('<h6')
  })

  it('opens links in a new tab without leaking the referrer', () => {
    const markup = html('[x](https://example.com)')
    expect(markup).toContain('href="https://example.com"')
    expect(markup).toContain('target="_blank"')
    expect(markup).toContain('rel="noreferrer"')
  })

  it('never emits an href the parser rejected', () => {
    const markup = html('[click](javascript:alert(1)) <img src=x onerror=y>')
    expect(markup).not.toContain('href')
    expect(markup).not.toContain('javascript:')
    // The literal angle brackets are escaped text, not an element.
    expect(markup).not.toContain('<img')
    expect(markup).toContain('&lt;img')
  })

  it('escapes html that appears in the source', () => {
    expect(html('a <script>alert(1)</script> b')).not.toContain('<script>')
  })

  it('applies a caller class to the root', () => {
    expect(
      renderToStaticMarkup(<Markdown source="x" className="max-w-2xl" />),
    ).toContain('max-w-2xl')
  })

  it('renders plain prose with the same text it was given', () => {
    const source = 'Inträde 150: -\nInsläpp mellan 17.45-18.00'
    const markup = html(source)
    expect(markup).toContain('Inträde 150: -')
    expect(markup).toContain('Insläpp mellan 17.45-18.00')
  })

  it('anchors a label whose url only the facets carry', () => {
    // The VEN-1004 case, as a real record publishes it: the flattened text
    // says "Tickster" and nothing else, and the url is in the facet.
    const source = 'Biljetter via Tickster'
    const markup = renderToStaticMarkup(
      <Markdown
        source={source}
        facets={[
          {
            byteStart: source.indexOf('Tickster'),
            byteEnd: source.length,
            uri: 'https://secure.tickster.com/sv/17beu00e7c24ucy',
          },
        ]}
      />,
    )
    expect(markup).toContain(
      '<a href="https://secure.tickster.com/sv/17beu00e7c24ucy" target="_blank" rel="noreferrer"',
    )
    expect(markup).toContain('>Tickster</a>')
    // The escaping the facet rewrite applies is invisible in the output.
    expect(markup).not.toContain('\\')
  })

  it('anchors a bare mail address', () => {
    const markup = html('Anmälan: info@hojden.house')
    expect(markup).toContain('href="mailto:info@hojden.house"')
    expect(markup).toContain('>info@hojden.house</a>')
    // A mail client takes the href; a new tab would just be left open.
    expect(markup).not.toContain('target')
  })

  it('leaves a web link in a new tab whatever case its scheme is in', () => {
    // A facet's uri reaches the href verbatim, and an uppercase scheme is a
    // url like any other — matched case-sensitively it lost both the new tab
    // and the referrer policy.
    for (const href of ['https://x.example/a', 'HTTPS://x.example/a']) {
      const markup = renderToStaticMarkup(
        <Markdown
          source="Biljetter här"
          facets={[{ byteStart: 10, byteEnd: 13, uri: href }]}
        />,
      )
      expect(markup).toContain('target="_blank"')
      expect(markup).toContain('rel="noreferrer"')
    }
  })

  it('anchors a bare www host', () => {
    const markup = html('mer info på www.arneforsen.se')
    expect(markup).toContain('href="http://www.arneforsen.se"')
    expect(markup).toContain('>www.arneforsen.se</a>')
  })
})
