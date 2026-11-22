import { bareHost, safeDescriptionHref } from './url.ts'

// Hand-written rather than remark because plain text must come out unchanged:
// all 237 descriptions in VenueCMS's mirror repo lean on single newlines for
// meaning (lineup credits, door times, one per line), which CommonMark folds
// into one paragraph. Unsupported syntax degrades to the literal characters.

export type MdInline =
  | { kind: 'text'; text: string }
  | { kind: 'break' }
  | { kind: 'code'; text: string }
  | { kind: 'strong'; children: Array<MdInline> }
  | { kind: 'em'; children: Array<MdInline> }
  | { kind: 'link'; href: string; children: Array<MdInline> }

export type MdBlock =
  | { kind: 'paragraph'; children: Array<MdInline> }
  | { kind: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; children: Array<MdInline> }
  | { kind: 'code-block'; text: string }
  | {
      kind: 'list'
      ordered: boolean
      start: number
      items: Array<Array<MdInline>>
    }
  | { kind: 'quote'; children: Array<MdBlock> }
  | { kind: 'rule' }

// Untrusted input, recursive walk: both markers need a depth floor, past which
// they are the text they look like.
const QUOTE_DEPTH_MAX = 4
const EMPHASIS_DEPTH_MAX = 16

const ATX_RE = /^ {0,3}(#{1,6})[ \t]+(.*)$/
// Checked before the bullet rule on purpose: `- - -` matches both.
const RULE_RE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/
// Narrowed against the corpus: a lone `-` is a prose separator there, not an
// empty item, and a line-leading `+` joins performers (3 uses, 0 lists).
const BULLET_RE = /^ {0,3}[-*][ \t]+(\S.*)$/
const ORDERED_RE = /^ {0,3}(\d{1,9})[.)][ \t]+(\S.*)$/
const QUOTE_RE = /^ {0,3}>[ \t]?(.*)$/
const ITEM_CONTINUATION_RE = /^ {2,}\S/
const TRAILING_HASHES_RE = /(?:^|[ \t])#+[ \t]*$/

export function parseMarkdown(
  source: string,
  facets?: Array<MdLinkFacet>,
): Array<MdBlock> {
  const plain = () => parseBlocks(source.replace(/\r\n?/g, '\n').split('\n'), 0)
  if (!facets?.length) return plain()

  const applied = resolveFacets(source, facets)
  if (!applied.length) return plain()
  const rewritten = applyLinkFacets(source, applied)
  const blocks = parseBlocks(rewritten.replace(/\r\n?/g, '\n').split('\n'), 0)
  // The rewrite predicts how the block parser will read it; this checks the
  // prediction held. All or nothing: removing a failed facet's `[` can re-pair
  // the brackets around it, so a retry is just another prediction.
  return facetLinksIntact(blocks, applied) ? blocks : plain()
}

// A link the text does not spell out: the TipTap flatten keeps the label in
// `description` and puts the url here alone. 50 of the 82 facets in the mirror
// repo are label-only, so ignoring facets leaves those links unreachable.
//
// Offsets are UTF-8 byte offsets, not character indices.
export type MdLinkFacet = {
  byteStart: number
  byteEnd: number
  uri: string
}

// The repo sizes this array, so the rewrite needs a ceiling it does not pick.
export const FACET_MAX = 256

// The url is emitted inside `<…>`, so one of these would end the destination
// early. Dropped rather than escaped, which would point the link elsewhere.
const FACET_URI_BAD_RE = /[<>\n\r]/

// Rewriting the source into markdown, rather than threading byte offsets
// through every block rule, reuses one destination parser and one safety gate.
// The cost is that a facet must land where the parser still reads inline text.
function applyLinkFacets(
  source: string,
  resolved: Array<ResolvedFacet>,
): string {
  let out = ''
  let at = 0
  for (const facet of resolved) {
    const before = source.slice(at, facet.start)
    // A `!` against the opening bracket makes the pair an image token, whose
    // `!` is consumed — the published character would vanish. parseMarkdown's
    // check cannot see this one, since the link itself comes out as asked.
    const bang = before.endsWith('!') && !endsEscaped(before.slice(0, -1))
    out += bang ? `${before.slice(0, -1)}\\!` : before
    out += `[${escapeLabel(source.slice(facet.start, facet.end))}](<${facet.uri}>)`
    at = facet.end
  }
  return out + source.slice(at)
}

// An odd run of trailing backslashes escapes what follows; an even one is
// literal backslashes.
function endsEscaped(text: string): boolean {
  let run = 0
  while (run < text.length && text[text.length - 1 - run] === '\\') run++
  return run % 2 === 1
}

// Escaped rather than parsed: an author who linked "*day pass*" meant those
// words, and re-parsing would let a crafted label reach out of its own link.
function escapeLabel(label: string): string {
  return label.replace(/[!-/:-@[-`{-~]/g, '\\$&')
}

type ResolvedFacet = {
  start: number
  end: number
  uri: string
  label: string
}

// Same destination, text and order for every facet. Trailing blanks compare
// loosely: a label at the end of a line loses them to the paragraph reader.
function facetLinksIntact(
  blocks: Array<MdBlock>,
  applied: Array<ResolvedFacet>,
): boolean {
  const links: Array<{ href: string; text: string }> = []
  collectLinks(blocks, links)
  let at = 0
  for (const facet of applied) {
    const want = facet.label.replace(/[ \t]+$/, '')
    while (
      at < links.length &&
      !(
        links[at].href === facet.uri &&
        links[at].text.replace(/[ \t]+$/, '') === want
      )
    ) {
      at++
    }
    if (at === links.length) return false
    at++
  }
  return true
}

function collectLinks(
  blocks: Array<MdBlock>,
  out: Array<{ href: string; text: string }>,
): void {
  for (const block of blocks) {
    switch (block.kind) {
      case 'paragraph':
      case 'heading':
        collectInlineLinks(block.children, out)
        break
      case 'list':
        for (const item of block.items) collectInlineLinks(item, out)
        break
      case 'quote':
        collectLinks(block.children, out)
        break
      case 'code-block':
      case 'rule':
        break
    }
  }
}

function collectInlineLinks(
  nodes: Array<MdInline>,
  out: Array<{ href: string; text: string }>,
): void {
  for (const node of nodes) {
    switch (node.kind) {
      case 'link':
        out.push({ href: node.href, text: inlineToPlain(node.children) })
        break
      case 'strong':
      case 'em':
        collectInlineLinks(node.children, out)
        break
      case 'text':
      case 'break':
      case 'code':
        break
    }
  }
}

// Byte offsets → UTF-16 indices for the facets that survive, in one pass over the
// source. Walking the string once in byte order rather than measuring each
// facet's prefix keeps this linear in the text instead of quadratic in the facet
// count.
function resolveFacets(
  source: string,
  facets: Array<MdLinkFacet>,
): Array<ResolvedFacet> {
  const wanted = new Set<number>()
  const usable: Array<MdLinkFacet> = []
  for (const facet of facets) {
    if (usable.length >= FACET_MAX) break
    if (
      !Number.isInteger(facet.byteStart) ||
      !Number.isInteger(facet.byteEnd) ||
      facet.byteStart < 0 ||
      facet.byteEnd <= facet.byteStart
    ) {
      continue
    }
    if (typeof facet.uri !== 'string' || FACET_URI_BAD_RE.test(facet.uri)) {
      continue
    }
    // Destinations longer than the scanner will read cannot come back out as
    // links, so there is no point rewriting the text around them. Three
    // characters of the window go to the `(<` and `>` the rewrite adds.
    if (facet.uri.length > DESTINATION_MAX - 3) continue
    if (!safeDescriptionHref(facet.uri)) continue
    usable.push(facet)
    wanted.add(facet.byteStart)
    wanted.add(facet.byteEnd)
  }
  if (!usable.length) return []

  const indexAt = charIndexByByte(source, wanted)
  const resolved: Array<ResolvedFacet> = []
  for (const facet of usable) {
    const start = indexAt.get(facet.byteStart)
    const end = indexAt.get(facet.byteEnd)
    // Guessing at the edges of a range the text does not have would move the
    // link.
    if (start === undefined || end === undefined || end <= start) continue
    const label = source.slice(start, end)
    // A blank anchor is unclickable and unannounceable (one real record facets
    // the space between two sentences).
    if (!label.trim()) continue
    // A link cannot straddle two blocks; the rewrite would leave its syntax
    // showing on both sides.
    if (/[\n\r]/.test(label)) continue
    // `venue.se/tickets` reads as a destination even though nothing here
    // linkifies it, so a facet must not quietly point it elsewhere.
    if (relabelsAHost(label, facet.uri)) continue
    resolved.push({ start, end, uri: facet.uri, label })
  }

  // Publisher order is not document order (one record facets "Lördag" before
  // "Fredag"); the rewrite walks the source forwards.
  resolved.sort((a, b) => a.start - b.start)
  const taken = takenRanges(source)
  const kept: Array<ResolvedFacet> = []
  let consumed = 0
  let t = 0
  for (const facet of resolved) {
    // Overlapping facets cannot both become anchors; the earlier one wins.
    if (facet.start < consumed) continue
    // Both lists are sorted by start, so taken ranges are walked once across
    // all facets rather than rescanned per facet.
    while (t < taken.length && taken[t].end <= facet.start) t++
    if (t < taken.length && taken[t].start < facet.end) continue
    kept.push(facet)
    consumed = facet.end
  }
  return kept
}

type Range = { start: number; end: number }

// Text the inline scanner already reads as something other than prose:
// inserting `[`…`](<…>)` mid-token breaks the token instead of linking it.
// Best-effort — parseMarkdown's check catches anything missed here, at the cost
// of the whole description falling back to prose.
//
// Emphasis runs and block markers are deliberately absent: a facet covering one
// end of `*…*` keeps its link and loses only the styling, where declining would
// drop every link whose label merely contains a `*` or `_`.
function takenRanges(source: string): Array<Range> {
  const ranges = [
    ...fencedRanges(source),
    ...codeSpanRanges(source),
    ...inlineLinkRanges(source),
    ...escapeRanges(source),
    // Padded, unlike the rest: these two scan from a word boundary and the
    // rewrite inserts one. In `shop.www.evil.se` a facet over `shop.` leaves a
    // `)` that would turn the tail into an anchor for a host never named.
    ...padded(mailRanges(source)),
    ...padded(matchAll(source, BARE_LINK_RUN_RE)),
    ...matchAll(source, ANGLE_AUTOLINK_SCAN_RE),
  ]
  ranges.sort((a, b) => a.start - b.start)
  // Merged, so a caller can walk the list with one forward pointer.
  const merged: Array<Range> = []
  for (const range of ranges) {
    const last = merged.length ? merged[merged.length - 1] : undefined
    if (last && range.start <= last.end) {
      if (range.end > last.end) last.end = range.end
      continue
    }
    merged.push({ ...range })
  }
  return merged
}

// Deliberately looser than the bare-link scanners: this declines a rewrite, so
// over-reaching costs a redundant facet while under-reaching corrupts a url.
const BARE_LINK_RUN_RE = /(?:https?:\/\/|www\.)[^\s<]+/gi
// The same shape ANGLE_AUTOLINK_RE claims, as a global scan.
const ANGLE_AUTOLINK_SCAN_RE = /<[A-Za-z][A-Za-z0-9+.-]*:[^<>\s]*>/g

function padded(ranges: Array<Range>): Array<Range> {
  return ranges.map((r) => ({ start: r.start - 1, end: r.end + 1 }))
}

function matchAll(source: string, re: RegExp): Array<Range> {
  const ranges: Array<Range> = []
  re.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = re.exec(source)) !== null) {
    ranges.push({ start: match.index, end: match.index + match[0].length })
  }
  return ranges
}

// Every word, not just the first: "Se venue.se for mer info" shows a reader
// exactly one destination. DNS shape is what keeps prose out — `18.00` has a
// numeric tld, and a first label of one character spares the Swedish `t.ex`.
function relabelsAHost(label: string, uri: string): boolean {
  const target = uriHost(uri)
  for (const word of label.trim().split(/\s+/)) {
    const authority = word
      .replace(/^[^A-Za-z0-9]+/, '')
      .replace(/[^A-Za-z0-9]+$/, '')
      .split(/[/?#]/)[0]
    // A capital means prose, not a host: `.nu` is a real tld, so without this
    // "Boka.Nu är öppet" costs a real link.
    if (authority !== authority.toLowerCase()) continue
    if (authority.split('.')[0].length < 2) continue
    if (!isHostName(authority, 2)) continue
    if (target !== bareHost(authority)) return true
  }
  return false
}

// A `mailto:` has no hostname, and reading one off it gave every mail facet an
// empty target, declining any whose label mentioned a domain.
function uriHost(uri: string): string | undefined {
  try {
    const url = new URL(uri)
    if (url.protocol !== 'mailto:') return bareHost(url.hostname)
    const at = url.pathname.lastIndexOf('@')
    return at < 0 ? undefined : bareHost(url.pathname.slice(at + 1))
  } catch {
    return undefined
  }
}

// From the mail scanner's own scan, so a facet cannot relabel an address: an
// anchor reading `boka@venue.se` must not navigate elsewhere.
function mailRanges(source: string): Array<Range> {
  const found = mailAddresses(source)
  if (!found) return []
  const ranges: Array<Range> = []
  for (const [start, address] of found) {
    ranges.push({ start, end: start + address.length })
  }
  return ranges
}

// The bracket matcher skips whatever follows a backslash, escapable or not, so
// a facet starting one character after one has its `[` read as escaped text.
function escapeRanges(source: string): Array<Range> {
  const ranges: Array<Range> = []
  let at = source.indexOf('\\')
  while (at >= 0) {
    ranges.push({ start: at, end: at + 2 })
    at = source.indexOf('\\', at + 2)
  }
  return ranges
}

// Paired per block, the way the tokenizer pairs them: parseInline runs per
// block, so pairing over the whole string let an unclosed tick in an early
// paragraph swallow a real span's opener later on.
function codeSpanRanges(source: string): Array<Range> {
  const ranges: Array<Range> = []
  if (!source.includes('`')) return ranges
  for (const block of blockSegments(source)) {
    let i = block.start
    while (i < block.end) {
      if (source[i] !== '`') {
        i++
        continue
      }
      const run = runLength(source, i, '`')
      const end = findBacktickRun(source, i + run, run, block.end)
      // An unclosed run is literal text, but only that run: the tokenizer keeps
      // scanning past it and can still form a span further along.
      if (end < 0) {
        i += run
        continue
      }
      ranges.push({ start: i, end: end + run })
      i = end + run
    }
  }
  return ranges
}

// The unit the block parser hands to parseInline, and so the unit any inline
// token lives inside.
function blockSegments(source: string): Array<Range> {
  const segments: Array<Range> = []
  let open = -1
  let at = 0
  while (at <= source.length) {
    let lineEnd = at
    while (
      lineEnd < source.length &&
      source[lineEnd] !== '\n' &&
      source[lineEnd] !== '\r'
    ) {
      lineEnd++
    }
    const blank = !source.slice(at, lineEnd).trim()
    if (blank) {
      if (open >= 0) segments.push({ start: open, end: at })
      open = -1
    } else if (open < 0) {
      open = at
    }
    if (lineEnd >= source.length) break
    at = lineEnd + (source.startsWith('\r\n', lineEnd) ? 2 : 1)
  }
  if (open >= 0) segments.push({ start: open, end: source.length })
  return segments
}

// A facet landing inside a `[label](destination)` span would replace a working
// link with the literal characters of two. Approximated rather than parsed:
// calling readDestination here doubled the cost of the parser's slowest hostile
// input, 10k unclosed `[a](`.
function inlineLinkRanges(source: string): Array<Range> {
  const ranges: Array<Range> = []
  if (!source.includes('](')) return ranges
  for (const [open, close] of matchBrackets(source)) {
    if (source[close + 1] !== '(') continue
    const limit = Math.min(source.length, close + 2 + DESTINATION_MAX)
    let end = close + 2
    while (end < limit && source[end] !== ')') end++
    // An image's `!` is part of the token too.
    ranges.push({
      start: source[open - 1] === '!' ? open - 1 : open,
      end: end < limit ? end + 1 : close + 2,
    })
  }
  return ranges
}

function charIndexByByte(
  source: string,
  wanted: Set<number>,
): Map<number, number> {
  const at = new Map<number, number>()
  let bytes = 0
  let i = 0
  if (wanted.has(0)) at.set(0, 0)
  while (i < source.length) {
    const code = source.codePointAt(i) as number
    const width = code > 0xffff ? 2 : 1
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
    i += width
    if (wanted.has(bytes)) at.set(bytes, i)
  }
  return at
}

function fencedRanges(source: string): Array<Range> {
  const ranges: Array<Range> = []
  // A fence needs three of its marker, so a source with neither run has no code
  // block and does not need the line walk.
  if (!source.includes('```') && !source.includes('~~~')) return ranges
  let open: { start: number; marker: string } | null = null
  let at = 0
  while (at <= source.length) {
    let lineEnd = at
    while (
      lineEnd < source.length &&
      source[lineEnd] !== '\n' &&
      source[lineEnd] !== '\r'
    ) {
      lineEnd++
    }
    const line = source.slice(at, lineEnd)
    const fence = FENCE_RE.exec(line)
    if (fence) {
      if (!open) open = { start: at, marker: fence[1] }
      else if (isFenceClose(line, open.marker)) {
        ranges.push({ start: open.start, end: lineEnd })
        open = null
      }
    }
    if (lineEnd >= source.length) break
    at = lineEnd + (source.startsWith('\r\n', lineEnd) ? 2 : 1)
  }
  // An unterminated fence runs to the end of input, the same way the block
  // parser reads it.
  if (open) ranges.push({ start: open.start, end: source.length })
  return ranges
}

function parseBlocks(lines: Array<string>, quoteDepth: number): Array<MdBlock> {
  const blocks: Array<MdBlock> = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]

    if (!line.trim()) {
      i++
      continue
    }

    const fence = FENCE_RE.exec(line)
    if (fence) {
      const marker = fence[1]
      const body: Array<string> = []
      i++
      while (i < lines.length && !isFenceClose(lines[i], marker)) {
        body.push(lines[i])
        i++
      }
      // An unterminated fence runs to the end of input rather than reverting to
      // prose, so half a record can't disappear into a dropped block.
      if (i < lines.length) i++
      blocks.push({ kind: 'code-block', text: body.join('\n') })
      continue
    }

    const atx = ATX_RE.exec(line)
    if (atx) {
      const text = atx[2].replace(TRAILING_HASHES_RE, '').trim()
      // A marker with nothing after it is text, not an empty heading.
      if (text) {
        blocks.push({
          kind: 'heading',
          level: atx[1].length as 1 | 2 | 3 | 4 | 5 | 6,
          children: parseInline(text, true),
        })
        i++
        continue
      }
    }

    if (RULE_RE.test(line)) {
      blocks.push({ kind: 'rule' })
      i++
      continue
    }

    if (quoteDepth < QUOTE_DEPTH_MAX && QUOTE_RE.test(line)) {
      const inner: Array<string> = []
      while (i < lines.length) {
        const quoted = QUOTE_RE.exec(lines[i])
        if (!quoted) break
        inner.push(quoted[1])
        i++
      }
      blocks.push({
        kind: 'quote',
        children: parseBlocks(inner, quoteDepth + 1),
      })
      continue
    }

    const list = readList(lines, i)
    if (list) {
      blocks.push(list.block)
      i = list.next
      continue
    }

    const paragraph: Array<string> = []
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i])) {
      paragraph.push(lines[i].replace(/[ \t]+$/, ''))
      i++
    }
    // startsBlock() can fire on the very first line only when that line is a
    // quote past the depth cap, which this branch then has to consume as text.
    if (!paragraph.length) {
      paragraph.push(lines[i].replace(/[ \t]+$/, ''))
      i++
    }
    blocks.push({
      kind: 'paragraph',
      children: parseInline(paragraph.join('\n'), true),
    })
  }

  return blocks
}

function isFenceClose(line: string, marker: string): boolean {
  const close = FENCE_RE.exec(line)
  return Boolean(
    close && close[1][0] === marker[0] && close[1].length >= marker.length,
  )
}

// Any line that would open a block of its own, and so has to end the
// paragraph being accumulated.
function startsBlock(line: string): boolean {
  return (
    FENCE_RE.test(line) ||
    ATX_RE.test(line) ||
    RULE_RE.test(line) ||
    QUOTE_RE.test(line) ||
    BULLET_RE.test(line) ||
    ORDERED_RE.test(line)
  )
}

function readList(
  lines: Array<string>,
  from: number,
): { block: MdBlock; next: number } | null {
  const firstBullet = BULLET_RE.exec(lines[from])
  const firstOrdered = firstBullet ? null : ORDERED_RE.exec(lines[from])
  if (!firstBullet && !firstOrdered) return null

  const ordered = Boolean(firstOrdered)
  const start = firstOrdered ? Number(firstOrdered[1]) : 1
  const texts: Array<string> = [
    firstBullet ? firstBullet[1] : (firstOrdered as RegExpExecArray)[2],
  ]
  let i = from + 1

  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) break

    const bullet = BULLET_RE.exec(line)
    const numbered = bullet ? null : ORDERED_RE.exec(line)
    if (bullet || numbered) {
      // A bullet list and an ordered list are two blocks, never one.
      if (Boolean(numbered) !== ordered) break
      texts.push(bullet ? bullet[1] : (numbered as RegExpExecArray)[2])
      i++
      continue
    }

    if (ITEM_CONTINUATION_RE.test(line)) {
      texts[texts.length - 1] += '\n' + line.trim()
      i++
      continue
    }

    // An unindented prose line ends the list instead of being absorbed into
    // its last item.
    break
  }

  return {
    block: {
      kind: 'list',
      ordered,
      start,
      items: texts.map((t) => parseInline(t, true)),
    },
    next: i,
  }
}

// ---------------------------------------------------------------------------
// Inline
// ---------------------------------------------------------------------------

type Delim = {
  t: 'delim'
  char: '*' | '_'
  len: number
  open: boolean
  close: boolean
}
type Token = { t: 'node'; node: MdInline } | Delim

const PUNCT_RE = /[\p{P}\p{S}]/u
const WS_RE = /\s/
const AUTOLINK_RE = /https?:\/\/[^\s<]+/iy
const ANGLE_AUTOLINK_RE = /<([A-Za-z][A-Za-z0-9+.-]*:[^<>\s]*)>/y
const ESCAPABLE_RE = /[!-/:-@[-`{-~]/

// `allowLinks` is false inside link text: markdown has no nested anchors, and
// an autolink or `[…](…)` found there has to stay the characters it was.
function parseInline(source: string, allowLinks: boolean): Array<MdInline> {
  return resolveDelims(tokenizeInline(source, allowLinks))
}

function tokenizeInline(src: string, allowLinks: boolean): Array<Token> {
  const tokens: Array<Token> = []
  let text = ''
  // Matched once for the whole string: rescanning per bracket is quadratic,
  // 13s at 80k brackets on a public page's SSR path. A latch cannot bound it
  // either, since a later `[` can close where an earlier one cannot.
  const labelEnd = allowLinks ? matchBrackets(src) : null
  // Precomputed by start index: one pass, no rescanning per character.
  const mailAt = allowLinks ? mailAddresses(src) : null

  const flush = () => {
    if (text) {
      tokens.push({ t: 'node', node: { kind: 'text', text } })
      text = ''
    }
  }
  const node = (n: MdInline) => {
    flush()
    tokens.push({ t: 'node', node: n })
  }

  let i = 0
  while (i < src.length) {
    const ch = src[i]

    if (ch === '\n') {
      // Invisible either way, and dropping them keeps them from moving the
      // line wrap.
      text = text.replace(/[ \t]+$/, '')
      node({ kind: 'break' })
      i++
      // Kept against CommonMark, which collapses it: the corpus indents
      // sub-items by hand. Callers need `white-space: pre-wrap` for it to
      // survive HTML's own collapsing.
      continue
    }

    if (ch === '\\' && i + 1 < src.length && ESCAPABLE_RE.test(src[i + 1])) {
      text += src[i + 1]
      i += 2
      continue
    }

    if (ch === '`') {
      const run = runLength(src, i, '`')
      const end = findBacktickRun(src, i + run, run)
      if (end >= 0) {
        node({ kind: 'code', text: trimCodeSpan(src.slice(i + run, end)) })
        i = end + run
        continue
      }
      text += '`'.repeat(run)
      i += run
      continue
    }

    if (allowLinks && ch === '<') {
      ANGLE_AUTOLINK_RE.lastIndex = i
      const angle = ANGLE_AUTOLINK_RE.exec(src)
      if (angle) {
        const href = safeDescriptionHref(angle[1])
        if (href) {
          node({
            kind: 'link',
            href,
            children: [{ kind: 'text', text: angle[1] }],
          })
        } else {
          // Not a link and not a bare scheme either: show the whole token.
          text += angle[0]
        }
        i += angle[0].length
        continue
      }
    }

    if (labelEnd && (ch === '[' || (ch === '!' && src[i + 1] === '['))) {
      const open = ch === '!' ? i + 1 : i
      const label = labelEnd.get(open)
      // An unmatched `[` costs only itself: it falls through to the text branch
      // below and the next bracket gets its own chance.
      if (label !== undefined) {
        const dest = readDestination(src, label + 1)
        if (dest) {
          const inner = src.slice(open + 1, label)
          const href = safeDescriptionHref(dest.url)
          if (ch === '!') {
            // Not rendered: loading an arbitrary repo's remote asset would
            // leak the reader's IP and let it dictate page weight. The alt
            // text becomes a link, parsed rather than taken verbatim — reading
            // it raw published the backslash of an escape.
            const alt = inner.trim() ? parseInline(inner.trim(), false) : []
            if (href) {
              node({
                kind: 'link',
                href,
                children: alt.length ? alt : [{ kind: 'text', text: href }],
              })
            } else if (alt.length) {
              flush()
              for (const altNode of alt)
                tokens.push({ t: 'node', node: altNode })
            }
          } else if (href) {
            node({ kind: 'link', href, children: parseInline(inner, false) })
          } else {
            // Appended one at a time: a long label spread as arguments
            // overruns the argument limit.
            flush()
            for (const inner_token of tokenizeInline(inner, false)) {
              tokens.push(inner_token)
            }
          }
          i = dest.next
          continue
        }
      }
    }

    if (allowLinks && (ch === 'h' || ch === 'H') && !isWordChar(src[i - 1])) {
      AUTOLINK_RE.lastIndex = i
      const bare = AUTOLINK_RE.exec(src)
      if (bare) {
        const url = trimAutolinkTail(bare[0])
        const href = url ? safeDescriptionHref(url) : undefined
        if (href) {
          node({ kind: 'link', href, children: [{ kind: 'text', text: url }] })
          i += url.length
          continue
        }
      }
    }

    // 8 descriptions in the corpus write their link as a bare `www.` host.
    if (allowLinks && (ch === 'w' || ch === 'W') && startsHost(src[i - 1])) {
      const url = wwwAutolinkAt(src, i)
      // http, not https: a plaintext-only host fails outright under https,
      // while an https-only host redirects. GFM makes the same choice.
      const href = url ? safeDescriptionHref(`http://${url}`) : undefined
      if (href && url) {
        node({ kind: 'link', href, children: [{ kind: 'text', text: url }] })
        i += url.length
        continue
      }
    }

    // Matched where it starts, not at its `@`: by then a `_` in the local part
    // has already been tokenized as a delimiter, which published
    // `box_office@venue.se` as a link to `office@venue.se`.
    const address = mailAt?.get(i)
    if (address) {
      node({
        kind: 'link',
        href: `mailto:${address}`,
        children: [{ kind: 'text', text: address }],
      })
      i += address.length
      continue
    }

    if (ch === '*' || ch === '_') {
      const len = runLength(src, i, ch)
      flush()
      tokens.push(delimiter(src, i, len, ch))
      i += len
      continue
    }

    text += ch
    i++
  }

  flush()
  return tokens
}

function runLength(src: string, from: number, ch: string): number {
  let n = 0
  while (from + n < src.length && src[from + n] === ch) n++
  return n
}

function findBacktickRun(
  src: string,
  from: number,
  len: number,
  limit: number = src.length,
): number {
  let i = from
  while (i < limit) {
    if (src[i] !== '`') {
      i++
      continue
    }
    const run = runLength(src, i, '`')
    if (run === len) return i
    i += run
  }
  return -1
}

// CommonMark strips one space from each end of a code span when both are
// there, so `` ` `` can appear at an edge of the span.
function trimCodeSpan(text: string): string {
  if (text.length > 1 && text.startsWith(' ') && text.endsWith(' ')) {
    return text.slice(1, -1)
  }
  return text
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9]/.test(ch)
}

// Trailing sentence punctuation belongs to the sentence, not the url. A closing
// paren is kept when the url opened one, so `A_(b)` survives. `*` and `_` are
// here because in `**Tickets: https://example.com/x**` they are the author's
// emphasis, and swallowing them breaks the href and strands the `**`.
const AUTOLINK_TAIL = '.,;:!?\'"*_~>'

function trimAutolinkTail(url: string): string {
  let opens = 0
  let closes = 0
  for (const ch of url) {
    if (ch === '(') opens++
    else if (ch === ')') closes++
  }
  let end = url.length
  while (end > 0) {
    const ch = url[end - 1]
    if (AUTOLINK_TAIL.includes(ch)) {
      end--
      continue
    }
    if (ch === ')' && closes > opens) {
      end--
      closes--
      continue
    }
    break
  }
  return url.slice(0, end)
}

// ---------------------------------------------------------------------------
// Scheme-less links
// ---------------------------------------------------------------------------

// Flat classes and bounded on purpose: a sticky match that cannot backtrack,
// with the host grammar checked afterwards in code. An unbounded `[^\s<]+`
// here turned `'(www.a'.repeat(n)` into 14s at 120 KB on an SSR path.
const WWW_HOST_RE = /www\.[A-Za-z0-9.-]{1,253}/iy
const HOST_CHAR_RE = /[A-Za-z0-9.-]/
const URL_PATH_RE = /[^\s<]*/y
const HOST_LABEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/
// Bounded on both sides: an unbounded `+` either side of the `@` lets a long
// run of letters be rescanned from every position.
const MAIL_CANDIDATE_RE = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}/g
const MAIL_LOCAL_MAX = 64
// Any script: the corpus is Swedish, where an ASCII-only boundary test reads
// the character before a host as punctuation half the time.
const LETTER_OR_DIGIT_RE = /[\p{L}\p{N}]/u

// Not mid-word, and not after a character that makes this a piece of a longer
// name: `shop.www.a.se` is one host, and linking its tail points elsewhere.
function startsHost(prev: string | undefined): boolean {
  if (prev === undefined) return true
  return !LETTER_OR_DIGIT_RE.test(prev) && !'.-_@'.includes(prev)
}

// Every label of a host, checked against the DNS shape.
function isHostName(host: string, minLabels: number): boolean {
  const labels = host.split('.')
  if (labels.length < minLabels) return false
  for (const label of labels) {
    if (!HOST_LABEL_RE.test(label)) return false
  }
  // A trailing all-numeric label is an IP-ish shape, not a name; and a
  // one-letter tld does not exist.
  const tld = labels[labels.length - 1]
  return tld.length >= 2 && !/[0-9]/.test(tld)
}

// Three labels minimum (`www.`, a name, a tld): a bare `www.se` is a tld
// nobody typed as a link.
function wwwAutolinkAt(src: string, from: number): string | undefined {
  WWW_HOST_RE.lastIndex = from
  const match = WWW_HOST_RE.exec(src)
  if (!match) return undefined
  // A prefix of a host is a different host: `www.x.` + `ab.`×90 + `evil.com`
  // would otherwise link the first 257 characters. Tested on the raw match,
  // before a sentence's trailing dot is trimmed.
  const matchEnd = match.index + match[0].length
  if (matchEnd < src.length && HOST_CHAR_RE.test(src[matchEnd]))
    return undefined
  // A trailing dot or hyphen ends the sentence, not the host.
  const host = match[0].replace(/[.-]+$/, '')
  if (!isHostName(host, 3)) return undefined
  const next = src[from + host.length]
  // Userinfo is legal in a url but absent from prose links, and
  // `www.real.se@evil.example` reads as the first host, navigates to the second.
  if (next === '@') return undefined
  // A `:` is a port only when a number follows; otherwise it is a sentence's
  // colon ("Mer info: www.venue.se: biljetter") and bailing lost the link.
  if (next === ':') {
    return /[0-9]/.test(src[from + host.length + 1] ?? '') ? undefined : host
  }
  if (next !== '/' && next !== '?' && next !== '#') return host
  URL_PATH_RE.lastIndex = from + host.length
  const path = URL_PATH_RE.exec(src)
  return trimAutolinkTail(host + (path ? path[0] : ''))
}

// Keyed by start index: one global pass of a flat pattern, then the parts are
// checked in plain code.
function mailAddresses(src: string): Map<number, string> | null {
  if (!src.includes('@')) return null
  const found = new Map<number, string>()
  MAIL_CANDIDATE_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = MAIL_CANDIDATE_RE.exec(src)) !== null) {
    // Judged before the separators below are trimmed: a match beginning
    // mid-word does so because the local part ran past its bound.
    const prev = match.index > 0 ? src[match.index - 1] : undefined
    if (!startsHost(prev)) continue
    // A path separator in front of it means this `@` is inside a url, where
    // `shop.x.se/u@v.se` is one destination and not an address.
    if (prev !== undefined && '/?#'.includes(prev)) continue
    // The domain bound can stop mid-host, and a prefix of a domain is a
    // different one.
    const matchEnd = match.index + match[0].length
    if (matchEnd < src.length && HOST_CHAR_RE.test(src[matchEnd])) continue
    const at = match.index + match[0].indexOf('@')
    // Leading separators belong to the prose, not to the address.
    let from = match.index
    while (from < at && '.-_+%'.includes(src[from])) from++
    const local = src.slice(from, at)
    // Sentence punctuation after an address ends the sentence, not the host.
    const domain = src
      .slice(at + 1, match.index + match[0].length)
      .replace(/[.-]+$/, '')
    if (
      local &&
      local.length <= MAIL_LOCAL_MAX &&
      !local.endsWith('.') &&
      isHostName(domain, 2)
    ) {
      found.set(from, `${local}@${domain}`)
    }
  }
  return found.size ? found : null
}

function matchBrackets(src: string): Map<number, number> {
  const pairs = new Map<number, number>()
  const open: Array<number> = []
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    // An escaped bracket is a character, not a delimiter — the same rule the
    // tokenizer applies when it reaches one.
    if (ch === '\\') {
      i++
      continue
    }
    if (ch === '[') open.push(i)
    else if (ch === ']' && open.length) pairs.set(open.pop() as number, i)
  }
  return pairs
}

// Hand-rolled rather than a regex: the destination grammar nests parens and
// carries an optional title, which backtracks badly on hostile input. Every
// scan below is bounded by the window rather than the end of the string, or an
// unclosed `(` is re-read from the next `[` — 10s at 80 KB on an SSR path.
const DESTINATION_MAX = 2048

function readDestination(
  src: string,
  from: number,
): { url: string; next: number } | null {
  if (src[from] !== '(') return null
  const limit = Math.min(src.length, from + DESTINATION_MAX)
  let i = from + 1
  while (i < limit && WS_RE.test(src[i])) i++

  let url = ''
  if (src[i] === '<') {
    // indexOf over the whole string would be the same unbounded read.
    let end = i + 1
    while (end < limit && src[end] !== '>' && src[end] !== '\n') end++
    if (end >= limit || src[end] !== '>') return null
    url = src.slice(i + 1, end)
    i = end + 1
  } else {
    // Walked by index and sliced once: building the url a character at a time
    // made every rejected scan allocate as well as read.
    const start = i
    let depth = 0
    while (i < limit) {
      const ch = src[i]
      if (WS_RE.test(ch)) break
      if (ch === '(') depth++
      if (ch === ')') {
        if (depth === 0) break
        depth--
      }
      i++
    }
    if (i >= limit) return null
    url = src.slice(start, i)
  }

  while (i < limit && WS_RE.test(src[i])) i++
  // A title is accepted so it can be discarded: nothing in this UI shows one.
  const quote = src[i]
  if (quote === '"' || quote === "'" || quote === '(') {
    const closer = quote === '(' ? ')' : quote
    let end = i + 1
    while (end < limit && src[end] !== closer) end++
    if (end >= limit) return null
    i = end + 1
    while (i < limit && WS_RE.test(src[i])) i++
  }

  if (src[i] !== ')') return null
  return { url, next: i + 1 }
}

// Flanking, per CommonMark: whether a run of `*`/`_` can open emphasis, close it,
// or neither. The `_` rules are the ones that matter for this corpus — they are
// what keeps `snake_case` and a trailing `house_` as text.
function delimiter(
  src: string,
  at: number,
  len: number,
  char: '*' | '_',
): Delim {
  const prev = at > 0 ? src[at - 1] : '\n'
  const next = at + len < src.length ? src[at + len] : '\n'
  const prevWs = WS_RE.test(prev)
  const nextWs = WS_RE.test(next)
  const prevPunct = PUNCT_RE.test(prev)
  const nextPunct = PUNCT_RE.test(next)

  const left = !nextWs && (!nextPunct || prevWs || prevPunct)
  const right = !prevWs && (!prevPunct || nextWs || nextPunct)

  return {
    t: 'delim',
    char,
    len,
    open: char === '*' ? left : left && (!right || prevPunct),
    close: char === '*' ? right : right && (!left || nextPunct),
  }
}

// A run is spent two markers at a time (strong) and one at the end
// (emphasis), so `***x***` is strong wrapping em.
function chunkSizes(len: number): Array<number> {
  const sizes: Array<number> = []
  let left = len
  while (left >= 2) {
    sizes.push(2)
    left -= 2
  }
  if (left) sizes.push(1)
  return sizes
}

type Frame = {
  literal: string
  char: '*' | '_'
  len: number
  out: Array<MdInline>
}

function resolveDelims(tokens: Array<Token>): Array<MdInline> {
  const root: Array<MdInline> = []
  const stack: Array<Frame> = []
  // Open frames counted by char *and* length, so a closer that cannot match
  // anything is answered in constant time instead of re-walking the stack: 10k
  // unclosable openers followed by 10k closers is otherwise quadratic.
  const open = new Map<string, number>()
  const bump = (char: string, len: number, by: number) => {
    const key = `${char}${len}`
    open.set(key, (open.get(key) ?? 0) + by)
  }
  const out = () => (stack.length ? stack[stack.length - 1].out : root)

  for (const token of tokens) {
    if (token.t === 'node') {
      out().push(token.node)
      continue
    }

    const sizes = chunkSizes(token.len)
    // A closing run spends its innermost marker first — the one that pairs with
    // the opener nearest the top of the stack.
    if (token.close) sizes.reverse()

    for (const len of sizes) {
      if (token.close && (open.get(`${token.char}${len}`) ?? 0) > 0) {
        closeFrame(stack, root, token.char, len, bump)
        continue
      }
      // Past the depth cap a marker is text: the tree is walked recursively here
      // and again by the renderer, so deep enough is a blown stack during SSR.
      if (token.open && stack.length < EMPHASIS_DEPTH_MAX) {
        stack.push({
          literal: token.char.repeat(len),
          char: token.char,
          len,
          out: [],
        })
        bump(token.char, len, 1)
        continue
      }
      out().push({ kind: 'text', text: token.char.repeat(len) })
    }
  }

  // Whatever never closed was never markup. Drained in one pass rather than by
  // bubbling the deepest frame up through each of its parents: a surviving frame's
  // own nodes are all written before the frame above it opens, so stack order *is*
  // document order, and appending once is linear where re-copying was quadratic.
  for (const frame of stack) {
    root.push({ kind: 'text', text: frame.literal })
    for (const node of frame.out) root.push(node)
  }
  stack.length = 0
  return mergeText(root)
}

function closeFrame(
  stack: Array<Frame>,
  root: Array<MdInline>,
  char: '*' | '_',
  len: number,
  bump: (char: string, len: number, by: number) => void,
): void {
  let at = stack.length - 1
  while (at >= 0 && !(stack[at].char === char && stack[at].len === len)) at--
  if (at < 0) return
  // Frames opened inside the one being closed never closed themselves.
  while (stack.length - 1 > at) collapseTop(stack, root, bump)

  const frame = stack.pop() as Frame
  bump(frame.char, frame.len, -1)
  const node: MdInline =
    len === 2
      ? { kind: 'strong', children: frame.out }
      : { kind: 'em', children: frame.out }
  ;(stack.length ? stack[stack.length - 1].out : root).push(node)
}

function collapseTop(
  stack: Array<Frame>,
  root: Array<MdInline>,
  bump: (char: string, len: number, by: number) => void,
): void {
  const frame = stack.pop() as Frame
  bump(frame.char, frame.len, -1)
  const target = stack.length ? stack[stack.length - 1].out : root
  target.push({ kind: 'text', text: frame.literal })
  // Appended one at a time, not spread: `push(...nodes)` passes every node as an
  // argument, and a long enough description overruns the argument limit and
  // throws where it should merely render.
  for (const node of frame.out) target.push(node)
}

// Escapes, dropped markup and plain runs all arrive as separate text nodes;
// joining them keeps the rendered output from depending on where the scanner
// happened to stop.
function mergeText(nodes: Array<MdInline>): Array<MdInline> {
  const out: Array<MdInline> = []
  for (const node of nodes) {
    const merged =
      node.kind === 'strong' || node.kind === 'em' || node.kind === 'link'
        ? { ...node, children: mergeText(node.children) }
        : node
    if (merged.kind === 'text') {
      if (!merged.text) continue
      const last = out.length ? out[out.length - 1] : undefined
      if (last && last.kind === 'text') {
        out[out.length - 1] = { kind: 'text', text: last.text + merged.text }
        continue
      }
    }
    out.push(merged)
  }
  return out
}

// ---------------------------------------------------------------------------
// Plain text
// ---------------------------------------------------------------------------

// Markdown rendered for a surface that has no markup at all — today the ICS
// export, whose DESCRIPTION a calendar client shows verbatim.
export function markdownToPlainText(
  source: string,
  facets?: Array<MdLinkFacet>,
): string {
  return parseMarkdown(source, facets)
    .map(blockToPlain)
    .filter(Boolean)
    .join('\n\n')
}

function blockToPlain(block: MdBlock): string {
  switch (block.kind) {
    case 'paragraph':
    case 'heading':
      return inlineToPlain(block.children)
    case 'code-block':
      return block.text
    case 'list':
      return block.items
        .map(
          (item, i) =>
            `${block.ordered ? `${block.start + i}.` : '-'} ${inlineToPlain(item)}`,
        )
        .join('\n')
    case 'quote':
      return block.children.map(blockToPlain).filter(Boolean).join('\n\n')
    case 'rule':
      // A rule is a visual divider with no text to stand in for it, and the blank
      // line between its neighbours already says what it said.
      return ''
  }
}

function inlineToPlain(nodes: Array<MdInline>): string {
  return nodes
    .map((node) => {
      switch (node.kind) {
        case 'text':
          return node.text
        case 'break':
          return '\n'
        case 'code':
          return node.text
        case 'strong':
        case 'em':
          return inlineToPlain(node.children)
        case 'link': {
          const label = inlineToPlain(node.children)
          // An autolink is its own label; repeating the url would double it —
          // including the two the parser had to supply a scheme for, since a
          // reader of 'www.x.se (http://www.x.se)' learns nothing from it.
          const sameTarget =
            label === node.href ||
            node.href === `http://${label}` ||
            node.href === `mailto:${label}`
          return sameTarget ? label : `${label} (${node.href})`
        }
      }
    })
    .join('')
}
