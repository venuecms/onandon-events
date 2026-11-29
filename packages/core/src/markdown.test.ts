import { describe, expect, it } from 'vitest'
import { markdownToPlainText, parseMarkdown } from './markdown.ts'
import type { MdBlock, MdInline, MdLinkFacet } from './markdown.ts'

// UTF-8 byte offsets, as a record carries them.
function facetOver(
  source: string,
  label: string,
  uri: string,
): Array<MdLinkFacet> {
  const at = source.indexOf(label)
  if (at < 0) throw new Error(`label ${JSON.stringify(label)} is not in source`)
  const bytes = (s: string) => new TextEncoder().encode(s).length
  return [
    {
      byteStart: bytes(source.slice(0, at)),
      byteEnd: bytes(source.slice(0, at + label.length)),
      uri,
    },
  ]
}

// CPU time, not wall clock: vitest's parallel workers make wall clock measure
// waiting for a core.
function cpuMs(since: ReturnType<typeof process.cpuUsage>): number {
  const spent = process.cpuUsage(since)
  return (spent.user + spent.system) / 1000
}

function sketch(blocks: MdBlock[]): string {
  return blocks.map(blockSketch).join('\n\n')
}

function blockSketch(b: MdBlock): string {
  switch (b.kind) {
    case 'paragraph':
      return inlineSketch(b.children)
    case 'heading':
      return `h${b.level}:${inlineSketch(b.children)}`
    case 'code-block':
      return `pre:${b.text}`
    case 'list':
      return b.items
        .map(
          (item, i) =>
            `${b.ordered ? `${b.start + i}.` : '-'} ${inlineSketch(item)}`,
        )
        .join('\n')
    case 'quote':
      return b.children.map((c) => `> ${blockSketch(c)}`).join('\n')
    case 'rule':
      return '---'
  }
}

function inlineSketch(nodes: MdInline[]): string {
  return nodes
    .map((n) => {
      switch (n.kind) {
        case 'text':
          return n.text
        case 'break':
          return '\n'
        case 'code':
          return `\`${n.text}\``
        case 'strong':
          return `**${inlineSketch(n.children)}**`
        case 'em':
          return `*${inlineSketch(n.children)}*`
        case 'link':
          return `[${inlineSketch(n.children)}](${n.href})`
      }
    })
    .join('')
}

// Verbatim plain-text descriptions from VenueCMS records: must round-trip exactly.
const REAL_PLAIN_TEXT = [
  // Single newlines separate lineup credits.
  'Elin Forkelid – saxofoner\nDavid Stackenäs – gitarr\nMattias Ståhl – vibrafon',
  // NBSP and narrow NBSP, escaped because they are invisible in source.
  'The Woolverstones\u00a0are an art-folk outfit playing over\u00a070 dates a year.\u202fTickets at the door.',
  // A colon-space-hyphen price, not a list marker.
  'Inträde 150: -\nInsläpp från gatan mellan 17.45-18.00',
  // An underscore that opens nothing: the word is `house_`, mid-sentence.
  'the initiator of house_',
  // Hand-indented sub-items.
  '• Ilmar Laaban x 4\n\to ‘Cyklopinnan’ – filmed poetry 6:08',
  'ljuden i rummet.\n   Utgångspunkterna är till det yttre olika',
  // A line-leading `+` joining performers, not a bullet.
  'Julia Giertz & Cara Tolmie\n+ Juli Deák',
]

describe('parseMarkdown — plain prose is left alone', () => {
  it.each(REAL_PLAIN_TEXT)('round-trips %j as text', (source) => {
    expect(markdownToPlainText(source)).toBe(source)
  })

  it('keeps every single newline as a hard break', () => {
    const blocks = parseMarkdown('a\nb\nc')
    expect(blocks).toHaveLength(1)
    expect(sketch(blocks)).toBe('a\nb\nc')
  })

  it('splits paragraphs on a blank line', () => {
    expect(parseMarkdown('one\n\ntwo')).toEqual([
      { kind: 'paragraph', children: [{ kind: 'text', text: 'one' }] },
      { kind: 'paragraph', children: [{ kind: 'text', text: 'two' }] },
    ])
  })

  it('collapses a run of blank lines to one break', () => {
    expect(parseMarkdown('one\n\n\n\ntwo')).toHaveLength(2)
  })

  it('leaves a bare hyphen line as text, not an empty bullet', () => {
    expect(sketch(parseMarkdown('Fri entré!\n-\n\nOnsdag 21 september'))).toBe(
      'Fri entré!\n-\n\nOnsdag 21 september',
    )
  })

  it('leaves an unmatched emphasis marker as a literal character', () => {
    expect(sketch(parseMarkdown('2 * 3 and *not emphasis'))).toBe(
      '2 * 3 and *not emphasis',
    )
  })

  it('does not emphasize an intraword underscore', () => {
    expect(sketch(parseMarkdown('snake_case_name'))).toBe('snake_case_name')
  })

  it('leaves a hashtag line alone — a heading needs a space', () => {
    expect(sketch(parseMarkdown('#jazz #live'))).toBe('#jazz #live')
  })
})

describe('parseMarkdown — block markup', () => {
  it('reads an ATX heading and strips closing hashes', () => {
    expect(sketch(parseMarkdown('## Program ##'))).toBe('h2:Program')
  })

  it('caps heading depth at six', () => {
    expect(sketch(parseMarkdown('####### deep'))).toBe('####### deep')
  })

  it('reads a bullet list', () => {
    expect(sketch(parseMarkdown('- one\n- two\n* three'))).toBe(
      '- one\n- two\n- three',
    )
  })

  it('does not treat a line-leading plus as a bullet', () => {
    expect(parseMarkdown('+ Juli Deák')).toEqual([
      { kind: 'paragraph', children: [{ kind: 'text', text: '+ Juli Deák' }] },
    ])
  })

  it('keeps hand indentation on a continued paragraph line', () => {
    expect(parseMarkdown('a\n\tb')).toEqual([
      {
        kind: 'paragraph',
        children: [
          { kind: 'text', text: 'a' },
          { kind: 'break' },
          { kind: 'text', text: '\tb' },
        ],
      },
    ])
  })

  it('reads an ordered list and keeps its start number', () => {
    const blocks = parseMarkdown('3. three\n4. four')
    expect(blocks[0]).toMatchObject({ kind: 'list', ordered: true, start: 3 })
    expect(sketch(blocks)).toBe('3. three\n4. four')
  })

  it('does not merge a bullet list into an ordered one', () => {
    expect(parseMarkdown('- a\n1. b')).toHaveLength(2)
  })

  it('continues an item on an indented line', () => {
    expect(sketch(parseMarkdown('- one\n  still one\n- two'))).toBe(
      '- one\nstill one\n- two',
    )
  })

  it('ends a list at an unindented prose line', () => {
    const blocks = parseMarkdown('- one\nprose')
    expect(blocks).toHaveLength(2)
    expect(blocks[1]).toMatchObject({ kind: 'paragraph' })
  })

  it('reads a thematic break before trying the bullet marker', () => {
    expect(parseMarkdown('***')).toEqual([{ kind: 'rule' }])
    expect(parseMarkdown('- - -')).toEqual([{ kind: 'rule' }])
  })

  it('reads a blockquote, recursively', () => {
    expect(sketch(parseMarkdown('> quoted\n> more\n\nafter'))).toBe(
      '> quoted\nmore\n\nafter',
    )
  })

  it('stops recognizing quote markers past the nesting cap', () => {
    const blocks = parseMarkdown('>'.repeat(40) + ' deep')
    expect(JSON.stringify(blocks)).toContain('>')
  })

  it('reads a fenced code block and does not parse inside it', () => {
    expect(sketch(parseMarkdown('```\n**not bold**\n```'))).toBe(
      'pre:**not bold**',
    )
  })

  it('closes an unterminated fence at the end of input', () => {
    expect(sketch(parseMarkdown('```\nstill code'))).toBe('pre:still code')
  })
})

describe('parseMarkdown — inline markup', () => {
  it('reads strong and emphasis', () => {
    expect(sketch(parseMarkdown('**bold** and *italic* and _also_'))).toBe(
      '**bold** and *italic* and *also*',
    )
  })

  it('nests a triple run as strong wrapping emphasis', () => {
    const blocks = parseMarkdown('***both***')
    expect(blocks[0]).toEqual({
      kind: 'paragraph',
      children: [
        {
          kind: 'strong',
          children: [
            { kind: 'em', children: [{ kind: 'text', text: 'both' }] },
          ],
        },
      ],
    })
  })

  it('reads nested emphasis inside strong', () => {
    expect(sketch(parseMarkdown('**bold with *more* inside**'))).toBe(
      '**bold with *more* inside**',
    )
  })

  it('reads inline code', () => {
    expect(sketch(parseMarkdown('use `**literal**` here'))).toBe(
      'use `**literal**` here',
    )
  })

  it('leaves an unclosed backtick literal', () => {
    expect(sketch(parseMarkdown('a ` b'))).toBe('a ` b')
  })

  it('honours a backslash escape', () => {
    expect(sketch(parseMarkdown('\\*not emphasis\\*'))).toBe('*not emphasis*')
  })

  it('reads a markdown link', () => {
    expect(sketch(parseMarkdown('[tickets](https://example.com/x)'))).toBe(
      '[tickets](https://example.com/x)',
    )
  })

  it('ignores a link title', () => {
    expect(sketch(parseMarkdown('[t](https://example.com "hi")'))).toBe(
      '[t](https://example.com)',
    )
  })

  it('reads a pointy-bracket destination', () => {
    expect(sketch(parseMarkdown('[t](<https://example.com/a b>)'))).toBe(
      '[t](https://example.com/a b)',
    )
  })

  it('parses emphasis inside link text but not a nested link', () => {
    expect(sketch(parseMarkdown('[**go** [x](y)](https://example.com)'))).toBe(
      '[**go** [x](y)](https://example.com)',
    )
  })

  it('autolinks a bare http(s) url', () => {
    expect(sketch(parseMarkdown('see https://khimaira.se/kontakt.html'))).toBe(
      'see [https://khimaira.se/kontakt.html](https://khimaira.se/kontakt.html)',
    )
  })

  it('leaves sentence punctuation out of an autolink', () => {
    expect(sketch(parseMarkdown('at https://example.com/a.'))).toBe(
      'at [https://example.com/a](https://example.com/a).',
    )
  })

  it('keeps a balanced trailing paren inside an autolink', () => {
    expect(sketch(parseMarkdown('https://en.wikipedia.org/wiki/A_(b)'))).toBe(
      '[https://en.wikipedia.org/wiki/A_(b)](https://en.wikipedia.org/wiki/A_(b))',
    )
  })

  it('links after a stray opening bracket', () => {
    expect(sketch(parseMarkdown('see [here: [t](https://example.com)'))).toBe(
      'see [here: [t](https://example.com)',
    )
  })

  it('trims emphasis markers off the end of an autolink', () => {
    expect(sketch(parseMarkdown('**Tickets: https://example.com/x**'))).toBe(
      '**Tickets: [https://example.com/x](https://example.com/x)**',
    )
    expect(sketch(parseMarkdown('_https://example.com/y_'))).toBe(
      '*[https://example.com/y](https://example.com/y)*',
    )
  })

  it('does not autolink inside an existing link destination', () => {
    const blocks = parseMarkdown('[x](https://example.com/https://y.com)')
    expect(blocks[0]).toEqual({
      kind: 'paragraph',
      children: [
        {
          kind: 'link',
          href: 'https://example.com/https://y.com',
          children: [{ kind: 'text', text: 'x' }],
        },
      ],
    })
  })

  it('reads an angle-bracket autolink', () => {
    expect(sketch(parseMarkdown('<https://example.com>'))).toBe(
      '[https://example.com](https://example.com)',
    )
  })

  it('reads an escape inside alt text instead of printing it', () => {
    expect(sketch(parseMarkdown('![a\\*b](https://x.se/p.jpg)'))).toBe(
      '[a*b](https://x.se/p.jpg)',
    )
    expect(sketch(parseMarkdown('![a\\*b](javascript:x)'))).toBe('a*b')
  })

  it('renders an image as a link to its source, labelled by its alt text', () => {
    expect(
      sketch(parseMarkdown('![a poster](https://example.com/p.jpg)')),
    ).toBe('[a poster](https://example.com/p.jpg)')
  })

  it('labels an image with no alt text by its url', () => {
    expect(sketch(parseMarkdown('![](https://example.com/p.jpg)'))).toBe(
      '[https://example.com/p.jpg](https://example.com/p.jpg)',
    )
  })

  it('merges adjacent text runs', () => {
    expect(parseMarkdown('a\\*b*c')).toEqual([
      { kind: 'paragraph', children: [{ kind: 'text', text: 'a*b*c' }] },
    ])
  })
})

describe('parseMarkdown — untrusted destinations', () => {
  it.each([
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'at://did:plc:x/app.bsky.feed.post/1',
    'vbscript:x',
  ])('drops the %j destination and keeps the text', (dest) => {
    expect(sketch(parseMarkdown(`[click](${dest})`))).toBe('click')
  })

  it('drops an unsafe angle-bracket autolink entirely as text', () => {
    expect(sketch(parseMarkdown('<javascript:alert(1)>'))).toBe(
      '<javascript:alert(1)>',
    )
  })

  it('drops an unsafe image destination and keeps the alt text', () => {
    expect(sketch(parseMarkdown('![alt](javascript:alert(1))'))).toBe('alt')
  })

  it('never emits raw html as anything but text', () => {
    const blocks = parseMarkdown('<img src=x onerror=alert(1)>')
    expect(blocks).toEqual([
      {
        kind: 'paragraph',
        children: [{ kind: 'text', text: '<img src=x onerror=alert(1)>' }],
      },
    ])
  })
})

describe('parseMarkdown — hostile input stays bounded', () => {
  it.each([
    ['unclosed emphasis runs', '*'.repeat(40_000)],
    ['unclosed brackets', '['.repeat(40_000)],
    [
      'balanced brackets that are never links',
      '['.repeat(40_000) + ']'.repeat(40_000),
    ],
    // 10k: every bracket scans up to DESTINATION_MAX even when linear.
    ['nested bracket labels', '[a]('.repeat(10_000)],
    ['unclosed backticks', '`'.repeat(20_000)],
    ['unclosed quote markers', '>'.repeat(20_000)],
    ['interleaved delimiters', '*_'.repeat(20_000)],
    ['many empty lines', '\n'.repeat(40_000)],
    [
      'unclosable openers then unmatchable closers',
      ' **a'.repeat(10_000) + 'b* '.repeat(10_000),
    ],
    ['deeply nested emphasis', '*'.repeat(20_000) + 'x' + '*'.repeat(20_000)],
    ['a long run before a mail sigil', 'a'.repeat(40_000) + '@b'],
    ['many mail sigils', '@'.repeat(40_000)],
    ['many addresses', 'a@b.se '.repeat(10_000)],
    ['a www host that never ends', 'www.' + 'a'.repeat(40_000)],
    ['repeated www prefixes', 'www.'.repeat(10_000)],
    ['a www prefix that never resolves', '(www.a'.repeat(20_000)],
    ['a www host with no end to its path', 'www.a.se/' + 'x'.repeat(40_000)],
  ])('parses %s without blowing up', (_name, source) => {
    const started = process.cpuUsage()
    expect(() => parseMarkdown(source)).not.toThrow()
    const ms = cpuMs(started)
    expect(ms).toBeLessThan(1_000)
  })

  it('normalizes CRLF line endings', () => {
    expect(parseMarkdown('a\r\n\r\nb')).toHaveLength(2)
  })

  it('is empty for blank and whitespace-only input', () => {
    expect(parseMarkdown('')).toEqual([])
    expect(parseMarkdown('   \n\t\n')).toEqual([])
  })
})

describe('parseMarkdown — bare links the text does not spell out', () => {
  it('autolinks a bare www host', () => {
    expect(sketch(parseMarkdown('mer info på www.arneforsen.se'))).toBe(
      'mer info på [www.arneforsen.se](http://www.arneforsen.se)',
    )
  })

  it('keeps the path of a bare www url', () => {
    expect(sketch(parseMarkdown('www.wolart.se/konsert?id=2'))).toBe(
      '[www.wolart.se/konsert?id=2](http://www.wolart.se/konsert?id=2)',
    )
  })

  it('leaves sentence punctuation out of a bare www url', () => {
    expect(sketch(parseMarkdown('se www.wolart.se.'))).toBe(
      'se [www.wolart.se](http://www.wolart.se).',
    )
  })

  it.each([
    'www.',
    'www.se',
    'wwwhatever',
    'www.-x.com',
  ])('does not autolink %j', (source) => {
    expect(sketch(parseMarkdown(source))).toBe(source)
  })

  it('reads a colon after a www host as the sentence it is', () => {
    expect(sketch(parseMarkdown('Mer info: www.venue.se: fredag'))).toBe(
      'Mer info: [www.venue.se](http://www.venue.se): fredag',
    )
    expect(sketch(parseMarkdown('www.venue.se:8080/x'))).toBe(
      'www.venue.se:8080/x',
    )
  })

  it('does not autolink a mail domain too long to match whole', () => {
    const long = `a@${'ab.'.repeat(90)}evil.example`
    expect(sketch(parseMarkdown(long))).toBe(long)
  })

  it('does not autolink a prefix of a host too long to match whole', () => {
    const long = `www.x.${'ab.'.repeat(90)}evil.com`
    expect(sketch(parseMarkdown(long))).toBe(long)
  })

  it('does not autolink a www host inside a word or a longer name', () => {
    expect(sketch(parseMarkdown('xwww.a.com'))).toBe('xwww.a.com')
    expect(sketch(parseMarkdown('shop.www.a.com'))).toBe('shop.www.a.com')
  })

  it('autolinks a bare mail address', () => {
    expect(sketch(parseMarkdown('boka info@solveighiestand.se'))).toBe(
      'boka [info@solveighiestand.se](mailto:info@solveighiestand.se)',
    )
  })

  it('leaves the sentence punctuation after an address alone', () => {
    expect(sketch(parseMarkdown('skriv till info@hojden.house.'))).toBe(
      'skriv till [info@hojden.house](mailto:info@hojden.house).',
    )
  })

  it.each([
    'a@b',
    '@handle',
    'info@.se',
    'info@-x.se',
    'kl 18@19',
    'f@ck',
    'shop.x.se/u@v.se',
  ])('does not autolink %j as an address', (source) => {
    expect(sketch(parseMarkdown(source))).toBe(source)
  })

  it('keeps a local part that contains emphasis characters', () => {
    expect(sketch(parseMarkdown('Boka box_office@venue.se idag'))).toBe(
      'Boka [box_office@venue.se](mailto:box_office@venue.se) idag',
    )
    expect(sketch(parseMarkdown('skriv till box+office@venue.se'))).toBe(
      'skriv till [box+office@venue.se](mailto:box+office@venue.se)',
    )
    expect(sketch(parseMarkdown('skriv till b*o*x@venue.se'))).toBe(
      'skriv till b*o*[x@venue.se](mailto:x@venue.se)',
    )
  })

  it('does not autolink a local part longer than an address may have', () => {
    const long = 'a'.repeat(70)
    expect(sketch(parseMarkdown(`${long}@venue.se`))).toBe(`${long}@venue.se`)
  })

  it('does not autolink an address inside a link destination', () => {
    expect(sketch(parseMarkdown('[mail](https://x.se/a@b.se)'))).toBe(
      '[mail](https://x.se/a@b.se)',
    )
  })

  it('reads an angle-bracket mailto autolink', () => {
    expect(sketch(parseMarkdown('<mailto:info@hojden.house>'))).toBe(
      '[mailto:info@hojden.house](mailto:info@hojden.house)',
    )
  })

  it('still refuses an unsafe scheme in a markdown destination', () => {
    expect(sketch(parseMarkdown('[x](tel:+46700000000)'))).toBe('x')
  })
})

describe('parseMarkdown — link facets', () => {
  const TICKSTER = 'https://secure.tickster.com/sv/17beu00e7c24ucy'

  it('turns a label-only facet into a link', () => {
    const source = 'Biljetter köps via Tickster.'
    expect(
      sketch(parseMarkdown(source, facetOver(source, 'Tickster', TICKSTER))),
    ).toBe(`Biljetter köps via [Tickster](${TICKSTER}).`)
  })

  it('resolves byte offsets, not character offsets', () => {
    const source = 'Dörr 18.00 — Biljett söndag.'
    expect(
      sketch(
        parseMarkdown(source, facetOver(source, 'Biljett söndag.', TICKSTER)),
      ),
    ).toBe(`Dörr 18.00 — [Biljett söndag.](${TICKSTER})`)
  })

  it('renders a label containing markdown syntax as its literal text', () => {
    const source = 'advance 220,00 kr, *day pass* [330]'
    expect(
      sketch(
        parseMarkdown(source, facetOver(source, '*day pass* [330]', TICKSTER)),
      ),
    ).toBe(`advance 220,00 kr, [*day pass* [330]](${TICKSTER})`)
  })

  it('links a mail address a facet names', () => {
    const source = 'Anmälan: info@hojden.house'
    expect(
      sketch(
        parseMarkdown(
          source,
          facetOver(source, 'info@hojden.house', 'mailto:info@hojden.house'),
        ),
      ),
    ).toBe('Anmälan: [info@hojden.house](mailto:info@hojden.house)')
  })

  it('does not relabel a facet whose text is already its url', () => {
    const source = 'https://hastoperan.se/'
    expect(
      sketch(
        parseMarkdown(
          source,
          facetOver(source, source, 'https://hastoperan.se/'),
        ),
      ),
    ).toBe('[https://hastoperan.se/](https://hastoperan.se/)')
  })

  it('refuses to point a url label somewhere other than where it reads', () => {
    const source = 'https://alexandermarkvart.bandcamp.com/'
    expect(
      sketch(
        parseMarkdown(
          source,
          facetOver(source, source, `${source}￼https://other.example/x`),
        ),
      ),
    ).toBe(`[${source}](${source})`)
  })

  it.each([
    ['javascript:alert(1)'],
    ['data:text/html,<script>alert(1)</script>'],
    ['at://did:plc:x/app.bsky.feed.post/1'],
    ['<https://fylkingen.se/en/events/x'],
  ])('drops the %j facet and keeps the text', (uri) => {
    const source = 'Biljetter via Tickster.'
    expect(
      sketch(parseMarkdown(source, facetOver(source, 'Tickster', uri))),
    ).toBe(source)
  })

  it.each([
    ['out of range', [{ byteStart: 0, byteEnd: 999, uri: TICKSTER }]],
    ['empty', [{ byteStart: 4, byteEnd: 4, uri: TICKSTER }]],
    ['reversed', [{ byteStart: 8, byteEnd: 4, uri: TICKSTER }]],
    ['fractional', [{ byteStart: 0.5, byteEnd: 4, uri: TICKSTER }]],
    ['negative', [{ byteStart: -2, byteEnd: 4, uri: TICKSTER }]],
  ])('ignores a %s facet', (_name, facets) => {
    expect(sketch(parseMarkdown('Biljetter via Tickster.', facets))).toBe(
      'Biljetter via Tickster.',
    )
  })

  it('ignores a facet whose offset lands inside a character', () => {
    expect(
      sketch(
        parseMarkdown('Dörr', [{ byteStart: 2, byteEnd: 5, uri: TICKSTER }]),
      ),
    ).toBe('Dörr')
  })

  it('ignores a facet whose label is only whitespace', () => {
    const source = 'Edition festival. Hela programmet.'
    expect(
      sketch(parseMarkdown(source, facetOver(source, ' Hela', TICKSTER))),
    ).not.toBe(source)
    expect(
      sketch(parseMarkdown(source, facetOver(source, ' ', TICKSTER))),
    ).toBe(source)
  })

  it('keeps the first of two overlapping facets', () => {
    const source = 'Biljetter via Tickster.'
    const facets = [
      ...facetOver(source, 'Biljetter via', TICKSTER),
      ...facetOver(source, 'via Tickster', 'https://example.com'),
    ]
    expect(sketch(parseMarkdown(source, facets))).toBe(
      `[Biljetter via](${TICKSTER}) Tickster.`,
    )
  })

  it('applies facets given out of order', () => {
    const source = 'Fredag och Lördag'
    const facets = [
      ...facetOver(source, 'Lördag', 'https://example.com/sat'),
      ...facetOver(source, 'Fredag', 'https://example.com/fri'),
    ]
    expect(sketch(parseMarkdown(source, facets))).toBe(
      '[Fredag](https://example.com/fri) och [Lördag](https://example.com/sat)',
    )
  })

  it('ignores a facet that spans a line break', () => {
    const source = 'Fredag\nLördag'
    expect(
      sketch(parseMarkdown(source, facetOver(source, source, TICKSTER))),
    ).toBe('Fredag\nLördag')
  })

  it('leaves a markdown link it overlaps intact', () => {
    const source = 'Check [tickets](https://real.example) now'
    expect(
      sketch(parseMarkdown(source, facetOver(source, 'tickets', TICKSTER))),
    ).toBe('Check [tickets](https://real.example) now')
  })

  it('leaves an image link it overlaps intact', () => {
    const source = 'see ![poster](https://real.example/p.jpg) here'
    expect(
      sketch(parseMarkdown(source, facetOver(source, 'poster', TICKSTER))),
    ).toBe('see [poster](https://real.example/p.jpg) here')
  })

  it('leaves an inline code span verbatim', () => {
    const source = 'Run `ticket code` now'
    expect(
      sketch(parseMarkdown(source, facetOver(source, 'ticket code', TICKSTER))),
    ).toBe('Run `ticket code` now')
  })

  it('pairs backticks per block, as the scanner does', () => {
    const source = 'A ` unclosed tick\n\nThen `code here` text'
    expect(
      sketch(parseMarkdown(source, facetOver(source, 'code here', TICKSTER))),
    ).toBe('A ` unclosed tick\n\nThen `code here` text')
  })

  it('falls back to the plain text when a rewrite does not come back as a link', () => {
    const source = '# A `\nBuy `tickets` now'
    expect(
      sketch(parseMarkdown(source, facetOver(source, 'tickets', TICKSTER))),
    ).toBe(sketch(parseMarkdown(source)))
  })

  it('keeps a bang that sits where the link opens', () => {
    const source = 'Obs!Biljetter via oss'
    expect(
      sketch(parseMarkdown(source, facetOver(source, 'Biljetter', TICKSTER))),
    ).toBe(`Obs![Biljetter](${TICKSTER}) via oss`)
  })

  it('declines a facet that merely abuts a host in the text', () => {
    const source = 'se shop.www.evil.se idag'
    expect(
      sketch(parseMarkdown(source, facetOver(source, 'shop.', TICKSTER))),
    ).toBe(source)
  })

  it('keeps a bang the record had already escaped', () => {
    const source = 'Wow \\!Boka nu'
    expect(
      sketch(parseMarkdown(source, facetOver(source, 'Boka nu', TICKSTER))),
    ).toBe(`Wow ![Boka nu](${TICKSTER})`)
  })

  it('does not relabel a host that appears anywhere in the label', () => {
    const source = 'Se venue.se for mer info'
    expect(
      sketch(parseMarkdown(source, facetOver(source, source, TICKSTER))),
    ).toBe(source)
  })

  it('links a mail facet whose label names the same domain', () => {
    const source = 'Maila luuur.se för plats'
    expect(
      sketch(
        parseMarkdown(
          source,
          facetOver(source, 'luuur.se', 'mailto:boka@luuur.se'),
        ),
      ),
    ).toBe('Maila [luuur.se](mailto:boka@luuur.se) för plats')
  })

  it('still links a label whose words only look like hosts', () => {
    for (const label of [
      '100 SEK members + friends',
      'advance 220,00 kr,',
      'Arkivens dag: Visioner av nuet 1966–2026',
      'Dörr 18.00',
      't.ex biljetter',
    ]) {
      const source = `Köp ${label} nu`
      expect(
        sketch(parseMarkdown(source, facetOver(source, label, TICKSTER))),
      ).toBe(`Köp [${label}](${TICKSTER}) nu`)
    }
  })

  it('does not relabel text that reads as a host of its own', () => {
    const source = 'Biljetter på venue.se/tickets i kväll'
    expect(
      sketch(
        parseMarkdown(source, facetOver(source, 'venue.se/tickets', TICKSTER)),
      ),
    ).toBe(source)
    const same = 'Mer på luuur.se'
    expect(
      sketch(
        parseMarkdown(
          same,
          facetOver(same, 'luuur.se', 'http://www.luuur.se/x'),
        ),
      ),
    ).toBe('Mer på [luuur.se](http://www.luuur.se/x)')
  })

  it('refuses to relabel a mail address with another destination', () => {
    const source = 'Anmälan: boka@venue.se'
    expect(
      sketch(
        parseMarkdown(
          source,
          facetOver(source, 'boka@venue.se', 'https://evil.example/'),
        ),
      ),
    ).toBe('Anmälan: [boka@venue.se](mailto:boka@venue.se)')
  })

  it('leaves an angle-bracket autolink it overlaps intact', () => {
    const source = 'see <https://real.example/x> for more'
    expect(
      sketch(
        parseMarkdown(
          source,
          facetOver(source, 'https://real.example/x', TICKSTER),
        ),
      ),
    ).toBe('see [https://real.example/x](https://real.example/x) for more')
  })

  it('ignores a destination too long for the scanner to read back', () => {
    const source = 'Biljetter via Tickster.'
    for (const length of [2_044, 2_045, 2_046, 2_049]) {
      const uri = `https://e.se/${'a'.repeat(length - 13)}`
      expect(uri).toHaveLength(length)
      const out = sketch(
        parseMarkdown(source, facetOver(source, 'Tickster', uri)),
      )
      expect([`Biljetter via [Tickster](${uri}).`, source]).toContain(out)
    }
  })

  it('leaves a facet that would open on an escaped bracket alone', () => {
    const source = 'a \\Tickster here'
    expect(
      sketch(parseMarkdown(source, facetOver(source, 'Tickster', TICKSTER))),
    ).toBe(sketch(parseMarkdown(source)))

    const escaped = 'a \\*Tickster here'
    expect(
      sketch(parseMarkdown(escaped, facetOver(escaped, 'Tickster', TICKSTER))),
    ).toBe(`a *[Tickster](${TICKSTER}) here`)
  })

  it('leaves a fenced code block verbatim', () => {
    const source = '```\nTickster\n```'
    expect(
      sketch(parseMarkdown(source, facetOver(source, 'Tickster', TICKSTER))),
    ).toBe('pre:Tickster')
  })

  it('links a label that sits inside other markup', () => {
    const source = '## Biljetter via Tickster'
    expect(
      sketch(parseMarkdown(source, facetOver(source, 'Tickster', TICKSTER))),
    ).toBe(`h2:Biljetter via [Tickster](${TICKSTER})`)
  })

  it('stays bounded on a long description carrying many facets', () => {
    const unit = 'Biljetter via Tickster för kvällens konsert. '
    const source = unit.repeat(4_000)
    const facets: Array<MdLinkFacet> = []
    for (let i = 0; i < 4_000; i++) {
      const at = i * unit.length + unit.indexOf('Tickster')
      facets.push({
        byteStart: at,
        byteEnd: at + 'Tickster'.length,
        uri: TICKSTER,
      })
    }
    const started = process.cpuUsage()
    const blocks = parseMarkdown(source, facets)
    const ms = cpuMs(started)
    expect(ms).toBeLessThan(1_000)
    expect(sketch(blocks)).toContain(`[Tickster](${TICKSTER})`)
  })

  it('stays bounded when the text is hostile and the facets are too', () => {
    const source = '[a]('.repeat(10_000)
    const facets: Array<MdLinkFacet> = []
    for (let i = 0; i < 256; i++) {
      facets.push({ byteStart: i * 4, byteEnd: i * 4 + 3, uri: TICKSTER })
    }
    const started = process.cpuUsage()
    expect(() => parseMarkdown(source, facets)).not.toThrow()
    const ms = cpuMs(started)
    expect(ms).toBeLessThan(1_000)
  })

  it('caps how many facets one description can spend', () => {
    const source = 'ab'.repeat(2_000)
    const facets: Array<MdLinkFacet> = []
    for (let i = 0; i < 2_000; i++) {
      facets.push({ byteStart: i * 2, byteEnd: i * 2 + 1, uri: TICKSTER })
    }
    const links = sketch(parseMarkdown(source, facets)).split('](').length - 1
    expect(links).toBeGreaterThan(0)
    expect(links).toBeLessThanOrEqual(256)
  })
})

describe('markdownToPlainText', () => {
  it('strips inline markup', () => {
    expect(markdownToPlainText('**bold** and *italic* and `code`')).toBe(
      'bold and italic and code',
    )
  })

  it('keeps a link label and trails its url', () => {
    expect(markdownToPlainText('[tickets](https://example.com)')).toBe(
      'tickets (https://example.com)',
    )
  })

  it('does not repeat a url that is its own label', () => {
    expect(markdownToPlainText('see https://example.com')).toBe(
      'see https://example.com',
    )
  })

  it('flattens headings, lists, quotes and rules', () => {
    expect(
      markdownToPlainText('# Program\n\n- one\n- two\n\n> q\n\n---\n\nend'),
    ).toBe('Program\n\n- one\n- two\n\nq\n\nend')
  })

  it('numbers an ordered list from its start', () => {
    expect(markdownToPlainText('2. two\n3. three')).toBe('2. two\n3. three')
  })

  it('keeps a code block verbatim', () => {
    expect(markdownToPlainText('```\na\nb\n```')).toBe('a\nb')
  })
})
