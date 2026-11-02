import { describe, expect, it } from 'vitest'
import { markdownToPlainText, parseMarkdown } from './markdown'
import type { MdBlock, MdInline } from './markdown'

// Flatten a parse back to a compact string so a test asserts shape without
// spelling out the whole node tree. Emphasis and links show their markers so
// "did this emphasize?" is visible in the expectation.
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

// Verbatim descriptions from `community.lexicon.calendar.event` records
// published by VenueCMS (did:plc:x7vdfeqeumaaa7t6baawarpv), sampled 2026-11-02.
// Every one of the 237 descriptions in that repo is plain text: the mapper
// flattens its TipTap body to text and joins blocks with a blank line. Only
// the records that fall back to the CMS's raw markdown `content` field carry
// markup, so a markdown renderer here is a renderer that has to leave plain
// prose *exactly* as it was. These cases are the regression fence for that.
const REAL_PLAIN_TEXT = [
  // Single newlines separate lineup credits. CommonMark collapses them into
  // one run of prose; this corpus would lose its line structure.
  'Elin Forkelid – saxofoner\nDavid Stackenäs – gitarr\nMattias Ståhl – vibrafon',
  // NBSP and narrow NBSP survive the TipTap flatten and must survive this
  // too — they are word-joining spaces inside a sentence, not markup.
  // Written as escapes because an irregular space is invisible in source.
  'The Woolverstones\u00a0are an art-folk outfit playing over\u00a070 dates a year.\u202fTickets at the door.',
  // A colon-space-hyphen price, not a list marker.
  'Inträde 150: -\nInsläpp från gatan mellan 17.45-18.00',
  // An underscore that opens nothing: the word is `house_`, mid-sentence.
  'the initiator of house_',
  // Hand-indented sub-items. CommonMark collapses the leading tab and the
  // leading spaces; the preformatted render this replaces did not.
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
    // From the FRIM Jam #8 record: `-` on its own line is a prose separator.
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
    // The VenueCMS mapper appends the event's tags as `#tag` text with
    // richtext facets. Reading them as headings would eat the first one.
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
    // Pathological input must not recurse without bound; past the cap the
    // markers render as the text they are.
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
    // 27 of the 237 sampled descriptions carry a bare URL; today they render
    // as unclickable text.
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
    // A `[` that never closes must cost only itself. Latching "no more links"
    // on the first failure silenced every link after one stray bracket.
    expect(sketch(parseMarkdown('see [here: [t](https://example.com)'))).toBe(
      'see [here: [t](https://example.com)',
    )
  })

  it('trims emphasis markers off the end of an autolink', () => {
    // Without this the href carries the `**` (a 404) and the strong span
    // never finds its closer, so the markers stay on screen.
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
  // Descriptions come out of arbitrary ATProto repos, so a destination is
  // attacker-controlled. Anything safeHref rejects must degrade to the link's
  // own text rather than reach an href.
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
  // SSR renders these synchronously on the request path, so a pathological
  // description must not be able to spend the server's time. A quadratic
  // delimiter scan is the classic way to lose this; the parser pairs
  // delimiters off one stack in a single pass instead.
  it.each([
    ['unclosed emphasis runs', '*'.repeat(40_000)],
    ['unclosed brackets', '['.repeat(40_000)],
    // Every bracket closes, so no "nothing closes" shortcut applies, and
    // every label fails at its destination. Rescanning per `[` was quadratic:
    // 13s at this size before the label pairs were precomputed once.
    [
      'balanced brackets that are never links',
      '['.repeat(40_000) + ']'.repeat(40_000),
    ],
    // 10k, not 20k: this is the slowest case even when linear, because every
    // bracket scans up to DESTINATION_MAX before giving up. At this size a
    // correct parser takes ~200ms and the quadratic one took ~2.5s, so the
    // budget below still separates them with room for a loaded CI box.
    ['nested bracket labels', '[a]('.repeat(10_000)],
    ['unclosed backticks', '`'.repeat(20_000)],
    ['unclosed quote markers', '>'.repeat(20_000)],
    ['interleaved delimiters', '*_'.repeat(20_000)],
    ['many empty lines', '\n'.repeat(40_000)],
    // The specific shape that defeats a stack re-walk: thousands of openers
    // that can only open, then thousands of closers that can match none of
    // them. This is what the per-(char,length) open counts are for.
    [
      'unclosable openers then unmatchable closers',
      ' **a'.repeat(10_000) + 'b* '.repeat(10_000),
    ],
    // Would nest 20k deep without the emphasis cap, and a tree that deep
    // overflows the stack on the recursive walk out of here — or in the
    // renderer, mid-SSR-stream.
    ['deeply nested emphasis', '*'.repeat(20_000) + 'x' + '*'.repeat(20_000)],
  ])('parses %s without blowing up', (_name, source) => {
    const started = process.hrtime.bigint()
    expect(() => parseMarkdown(source)).not.toThrow()
    const ms = Number(process.hrtime.bigint() - started) / 1e6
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

describe('markdownToPlainText', () => {
  // The ICS export has no markup: a calendar client shows DESCRIPTION
  // verbatim, so markdown has to come out as the prose it stands for.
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
