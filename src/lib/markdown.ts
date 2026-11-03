import { safeDescriptionHref } from './url'

// A small markdown parser for the one kind of text this app displays: the
// `description` of a `community.lexicon.calendar.event` record, and the
// `description` of a venue's presence/profile.
//
// Why parse at all (VEN-997): VenueCMS maps an event body to that field
// through one of two paths. A TipTap `contentJSON` body is flattened to plain
// text; a `content`-only body — events authored through the markdown editor
// before contentJSON existed, or created over the API — is published as its
// raw **markdown**. Both land in the same string field, and the app rendered
// both as preformatted text, so the markdown half showed its syntax.
//
// Why hand-written rather than remark/react-markdown: the constraint that
// decides this is not feature coverage, it is that *plain text must come out
// unchanged*. All 237 descriptions in VenueCMS's mirror repo are plain text,
// and they lean on single newlines for meaning — lineup credits, door times,
// prices, one per line. CommonMark folds those into one run of prose, so the
// correct renderer here is one where a newline is a hard break and a stray
// `*`, `_`, `#` or `-` stays the character it was. That is a semantics choice
// a parser has to be built around, not configured into; doing it with remark
// also means remark-gfm + remark-breaks + a sanitizer on the LCP element of
// the event page, against ~2 KB here (see VEN-860 for why that matters).
//
// What it deliberately does not do: raw HTML (there is none in the corpus and
// it is attacker-supplied text), reference links, tables, setext headings,
// nested lists, footnotes. Unsupported syntax degrades to the literal
// characters, which is the same thing the page showed before.
//
// Security: output is a typed tree the caller turns into React elements, so
// there is no HTML-string seam to inject through. Every destination goes
// through safeDescriptionHref, and one that fails it leaves no href behind at
// all.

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

// `> ` nests, and the input is untrusted, so the recursion needs a floor.
// Past it the markers are the text they look like.
const QUOTE_DEPTH_MAX = 4

// Likewise for `*`/`_`: real prose never nests emphasis more than two or
// three deep, and the tree is walked recursively both here and by the
// renderer.
const EMPHASIS_DEPTH_MAX = 16

const ATX_RE = /^ {0,3}(#{1,6})[ \t]+(.*)$/
// Checked before the bullet rule on purpose: `- - -` matches both.
const RULE_RE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/
// Two deliberate narrowings, both measured against the published corpus:
//
//  - The marker must be followed by content. A lone `-` on its own line is a
//    prose separator there, not an empty list item.
//  - `+` is not a marker. CommonMark accepts it, but the corpus uses a
//    line-leading `+` to join performers ("Julia Giertz & Cara Tolmie\n\n+
//    Juli Deák") and never once as a list — 3 occurrences, 0 real lists. `-`
//    and `*` stay, being what an author who means a list actually types.
const BULLET_RE = /^ {0,3}[-*][ \t]+(\S.*)$/
const ORDERED_RE = /^ {0,3}(\d{1,9})[.)][ \t]+(\S.*)$/
const QUOTE_RE = /^ {0,3}>[ \t]?(.*)$/
// Two spaces or more: enough to read as a continuation of the item above
// without swallowing the prose paragraph that merely follows a list.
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
  // The rewrite is a *prediction* about how the block parser will read the
  // text it produced, and resolveFacets declines the cases where that
  // prediction is known to fail. This is the check that the prediction held,
  // and it is the only guarantee that scales: every attempt to enumerate the
  // tokens a facet must stay out of was eventually out of phase with the
  // scanner by one block rule or another, which published the rewrite's own
  // syntax as prose. Here the scanner answers for itself.
  //
  // All or nothing by design. A second rewrite with the failures removed is
  // another prediction (removing a `[` can re-pair the brackets around it),
  // so a description that does not come out as asked renders as the prose it
  // was — which is what it rendered as before this existed.
  return facetLinksIntact(blocks, applied) ? blocks : plain()
}

// ---------------------------------------------------------------------------
// Link facets
// ---------------------------------------------------------------------------

// A link the description's own text does not spell out (VEN-1004). ATProto
// richtext facets (app.bsky.richtext.facet#link) name a byte range of the
// text and the url it points at, and that is how VenueCMS publishes every
// hyperlink its editor authored: the TipTap flatten keeps the *label* in
// `description` and puts the url here alone. 50 of the 82 facets in the
// mirror repo are label-only — "Tickster", "Biljett lördag.", "Purchase
// Three Day Festival Pass" — so a renderer that ignores facets renders those
// links as unremarkable prose with no way to reach them.
//
// Offsets are UTF-8 byte offsets into the published string, not character
// indices; Swedish prose makes the two differ constantly.
export type MdLinkFacet = {
  byteStart: number
  byteEnd: number
  uri: string
}

// Facets arrive from the same untrusted repo as the text. One link per 30
// characters of prose is already more than any real description carries, and
// the cap is what keeps a repo from making the rewrite below proportional to
// an array it chose the length of rather than to the text.
export const FACET_MAX = 256

// A facet's url is emitted inside `<…>`, where the destination scanner takes
// it verbatim up to the closing bracket — so a url that contains one of these
// could end the destination early, or (for a newline) end the line. Such a
// facet is dropped rather than repaired: trimming or escaping would silently
// point the link somewhere else.
const FACET_URI_BAD_RE = /[<>\n\r]/

// Applying facets by rewriting the source into markdown — rather than by
// threading byte offsets through every block rule — is deliberate. It reuses
// one destination parser, one safeDescriptionHref gate and one link node, and
// the whole transformation is a single pass that can be read in one sitting.
// What it costs is that a facet has to land somewhere the parser will still
// read as inline text, which is what takenRanges narrows and what the check
// in parseMarkdown finally decides.
function applyLinkFacets(
  source: string,
  resolved: Array<ResolvedFacet>,
): string {
  let out = ''
  let at = 0
  for (const facet of resolved) {
    const before = source.slice(at, facet.start)
    // A `!` right where the rewrite opens its bracket makes the pair an image
    // token, and an image's `!` is consumed — so the character the record
    // published would simply disappear from the page. Escaped back into the
    // prose it was: the check in parseMarkdown cannot see this one, because
    // the facet's own link comes out exactly as asked.
    //
    // Unless the `!` is already escaped, where the tokenizer consumes it
    // *before* it reaches the bracket and there is no image to form. Escaping
    // again would publish the backslash and still lose the `!`.
    const bang = before.endsWith('!') && !endsEscaped(before.slice(0, -1))
    out += bang ? `${before.slice(0, -1)}\\!` : before
    out += `[${escapeLabel(source.slice(facet.start, facet.end))}](<${facet.uri}>)`
    at = facet.end
  }
  return out + source.slice(at)
}

// Whether the character after this text would be escaped by it: an odd run of
// trailing backslashes escapes what follows, an even one is literal
// backslashes. Each facet reads only its own run, which is disjoint from the
// next facet's, so the whole rewrite stays linear in the text.
function endsEscaped(text: string): boolean {
  let run = 0
  while (run < text.length && text[text.length - 1 - run] === '\\') run++
  return run % 2 === 1
}

// Every character of the label is escaped rather than parsed, so the label
// renders as the literal text the record published. An author who linked the
// words "*day pass*" meant those words; re-reading the range as markdown
// would also let a crafted label reach out of its own link.
function escapeLabel(label: string): string {
  return label.replace(/[!-/:-@[-`{-~]/g, '\\$&')
}

type ResolvedFacet = {
  start: number
  end: number
  uri: string
  label: string
}

// Whether every applied facet came back out of the parse as the link it was
// asked to be: same destination, same visible text, same order. Trailing
// blanks are compared loosely because a label at the end of a line loses
// them to the paragraph reader, which is not a failed rewrite.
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

// Byte offsets → UTF-16 indices for the facets that survive, in one pass over
// the source. Walking the string once in byte order (rather than measuring
// each facet's prefix) is what keeps this linear in the text instead of
// quadratic in the facet count.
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
    // characters of the window go to the `(<` and `>` the rewrite adds, and a
    // uri that only *just* overruns is the case that would show its syntax.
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
    // An offset past the end of the text, or one that lands inside a
    // character, has no index — such a facet names a range this text does not
    // have, and guessing at its edges would move the link.
    if (start === undefined || end === undefined || end <= start) continue
    const label = source.slice(start, end)
    // An anchor whose text is blank is unreachable with a pointer and
    // unannounceable to a screen reader (one real record facets the single
    // space between two sentences).
    if (!label.trim()) continue
    // A link cannot straddle two blocks, and the rewrite would leave its
    // syntax showing on both sides.
    if (/[\n\r]/.test(label)) continue
    // The same rule the bare-link ranges enforce, for the hosts no scanner
    // claims: `venue.se/tickets` reads as a destination even though nothing
    // here linkifies it, so a facet must not quietly point it elsewhere.
    if (relabelsAHost(label, facet.uri)) continue
    resolved.push({ start, end, uri: facet.uri, label })
  }

  // Publisher order is not document order (one record facets "Lördag" before
  // "Fredag"), and the rewrite walks the source forwards.
  resolved.sort((a, b) => a.start - b.start)
  const taken = takenRanges(source)
  const kept: Array<ResolvedFacet> = []
  let consumed = 0
  let t = 0
  for (const facet of resolved) {
    // Overlapping facets cannot both become anchors; the earlier one wins,
    // which is the one whose label the reader meets first.
    if (facet.start < consumed) continue
    // Both lists are sorted by start, so the taken ranges are walked once
    // across all the facets rather than rescanned for each.
    while (t < taken.length && taken[t].end <= facet.start) t++
    if (t < taken.length && taken[t].start < facet.end) continue
    kept.push(facet)
    consumed = facet.end
  }
  return kept
}

type Range = { start: number; end: number }

// Text the inline scanner already reads as something other than prose. A
// facet overlapping one of these is declined, because inserting `[`…`](<…>)`
// into the middle of such a token does not make a link out of it — it breaks
// the token.
//
// Best-effort, by design: parseMarkdown checks the parse afterwards, so a
// token missed here costs granularity (the whole description falls back to
// prose instead of that one facet being skipped) and never correctness. What
// earns a rule a place here is being *common* — or being a policy decision
// rather than a mechanical one.
//
// Three of these are judgement calls and not only mechanics:
//
//  - A code span or code block promises that its text is the text that was
//    published, and a link inside one is not worth breaking that.
//  - Text that spells out its own url or mail address is left to the bare-link
//    scanners. A reader who can see where a link claims to go must not be sent
//    somewhere else, and a well-formed facet of that shape names the target
//    its text already shows anyway. The corpus has the malformed kind: one
//    record's facets carry two bandcamp urls concatenated into one, laid over
//    the two lines that each spell out a working one.
//
// Emphasis runs and block markers are deliberately *not* here, and that is a
// trade rather than an oversight. A facet covering one end of `*…*`, or a
// whole `- ` list line, does come out changed: the escaped marker no longer
// pairs, so a literal `*` is left in the prose, and a facetted bullet line
// renders as a paragraph. Both keep the link and lose only the styling — the
// publisher asked for the link, the marker was never the point, and declining
// these would instead throw away every link whose label merely contains a `*`
// or `_`. The corpus has no markdown in a facetted description at all.
function takenRanges(source: string): Array<Range> {
  const ranges = [
    ...fencedRanges(source),
    ...codeSpanRanges(source),
    ...inlineLinkRanges(source),
    ...escapeRanges(source),
    // Padded, unlike the rest: these two are scanned from a word boundary, and
    // the rewrite *inserts* one. A facet ending right where a url begins
    // leaves `)` in front of it — so in `shop.www.evil.se`, a facet over
    // `shop.` would turn the tail into an anchor for a host the prose never
    // named on its own. A facet starting right where one ends is the mirror
    // image: `[` is an ordinary url character, and the run swallows it.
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

// Every run the bare-link scanners will read as one url. Deliberately looser
// than those scanners (no word-boundary check, no host validation): this is
// used to *decline* a rewrite, so over-reaching costs a facet that would have
// been redundant, while under-reaching corrupts a url.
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

// Whether any word of the label reads as a host other than the one the uri
// goes to. Every word, not just the first: "Se venue.se for mer info" shows
// a reader exactly one destination, and it has to be the one they get.
//
// What keeps ordinary prose out of this is the DNS shape itself — a single
// word is not a host, `18.00` has a numeric tld, and the first label must be
// more than one character, which is what spares the Swedish `t.ex`.
function relabelsAHost(label: string, uri: string): boolean {
  const target = uriHost(uri)
  for (const word of label.trim().split(/\s+/)) {
    const authority = word
      .replace(/^[^A-Za-z0-9]+/, '')
      .replace(/[^A-Za-z0-9]+$/, '')
      .split(/[/?#]/)[0]
    // A capital letter means prose, not a host. Hosts are case-insensitive
    // and nobody writes one with capitals, while a missing space after a
    // period is ordinary ("Boka.Nu är öppet") — and `.nu` is a real tld, so
    // without this the sentence costs a real link.
    if (authority !== authority.toLowerCase()) continue
    if (authority.split('.')[0].length < 2) continue
    if (!isHostName(authority, 2)) continue
    if (target !== bareHost(authority)) return true
  }
  return false
}

// Where a destination actually goes, as a host. A `mailto:` has no hostname —
// reading one off it gave every mail facet an empty target, which declined
// every one whose label happened to mention a domain.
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

// `www.` is not part of a site's identity for this comparison: a label of
// `luuur.se` pointing at `http://www.luuur.se` is the same destination.
function bareHost(host: string): string {
  const lower = host.toLowerCase()
  return lower.startsWith('www.') ? lower.slice(4) : lower
}

// The addresses the mail scanner will claim, from the same scan it uses — so
// a facet cannot relabel one. An anchor reading `boka@venue.se` that
// navigates anywhere else is the same misdirection the url rule refuses.
function mailRanges(source: string): Array<Range> {
  const found = mailAddresses(source)
  if (!found) return []
  const ranges: Array<Range> = []
  for (const [start, address] of found) {
    ranges.push({ start, end: start + address.length })
  }
  return ranges
}

// A backslash and the character after it. The bracket matcher skips whatever
// follows a backslash, escapable or not, so a facet that begins one character
// after one would have its opening `[` read as escaped text — leaving the
// label unlinked and the destination showing as `](` plus a url.
function escapeRanges(source: string): Array<Range> {
  const ranges: Array<Range> = []
  let at = source.indexOf('\\')
  while (at >= 0) {
    ranges.push({ start: at, end: at + 2 })
    at = source.indexOf('\\', at + 2)
  }
  return ranges
}

// Backtick spans, paired the way the tokenizer pairs them: within one
// blank-line-delimited block, because parseInline runs per block and a
// backtick in one paragraph can never close against one in another. Pairing
// over the whole string instead put the pairs *out of phase* with the
// tokenizer's — an unclosed tick in an early paragraph swallowed the opener
// of a real span later on, and the span the tokenizer did form got rewritten
// into, which is the leak this list exists to prevent.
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
      // An unclosed run is literal text — but only that run. The tokenizer
      // keeps scanning past it and can still form a span further along, so
      // stopping here would leave that span unclaimed.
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

// Maximal runs of consecutive non-blank lines: the unit the block parser
// hands to parseInline, and so the unit any inline token lives inside.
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

// `[label](destination)` spans — a facet landing inside one would otherwise
// replace a working link with the literal characters of two.
//
// Approximated rather than parsed: the span runs to the first `)` within the
// destination window, which is where readDestination would stop except on a
// destination containing nested parens, and the brackets alone when there is
// no `)` to find (a label whose destination fails is re-tokenized with links
// off, so a rewrite inside it would show its syntax either way). Calling
// readDestination here instead doubled the cost of the slowest hostile input
// the parser has — 10k unclosed `[a](` — because it tests every character
// against a regex, and this is a loop over one character.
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

// Character ranges covered by fenced code blocks.
function fencedRanges(source: string): Array<Range> {
  const ranges: Array<Range> = []
  // A fence needs three of its marker, so a source with neither run has no
  // code block and does not need the line walk.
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
      // An unterminated fence runs to the end of input rather than reverting
      // to prose, so half a record can't disappear into a dropped block.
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
  // Where each `[` closes, matched once for the whole string instead of
  // rescanned per bracket. Two reasons it has to be precomputed:
  //
  //  - Rescanning is quadratic. `[`×n followed by `]`×n balances every label
  //    and fails every destination, so the old scan walked the rest of the
  //    input once per bracket: 13s at n = 80k, on text SSR'd for a public
  //    page from a repo that sets its own length.
  //  - The latch that used to bound it ("nothing closed, so stop trying")
  //    was wrong: a later `[` can close where an earlier one cannot. In
  //    `see [here: [t](url)` one stray bracket silenced the real link —
  //    the very thing this file exists to render.
  const labelEnd = allowLinks ? matchBrackets(src) : null
  // Mail addresses by the index they start at, for the same reason labels are
  // precomputed: one pass over the string, no rescanning per character.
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
      // Trailing spaces are invisible either way, and dropping them keeps
      // them from affecting where the line wraps.
      text = text.replace(/[ \t]+$/, '')
      node({ kind: 'break' })
      i++
      // Leading whitespace on the next line is kept, against CommonMark,
      // which collapses it. The corpus indents sub-items by hand — a tab
      // under a `•` line, three spaces under a paragraph — and collapsing
      // that is the structure the old preformatted render did show. Callers
      // render these runs with `white-space: pre-wrap` so the indent
      // survives HTML's own whitespace collapsing.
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
      // An unmatched `[` costs only itself: it falls through to the text
      // branch below and the next bracket gets its own chance.
      if (label !== undefined) {
        const dest = readDestination(src, label + 1)
        if (dest) {
          const inner = src.slice(open + 1, label)
          const href = safeDescriptionHref(dest.url)
          if (ch === '!') {
            // Images are not rendered: a description comes from an arbitrary
            // repo, and loading its remote asset would both leak the reader's
            // IP to it and let it dictate page weight. The alt text (or the
            // url, when there is none) becomes a link to the source instead.
            // Parsed, not taken verbatim: alt text is inline content like
            // any other, and reading it raw published the backslash of an
            // escape (`![a\*b](url)` showed `a\*b`).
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
            // The destination is unusable, so the label is all there is. No
            // href is left behind for it to have been. Appended one at a
            // time: a long label spread as arguments overruns the limit.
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

    // A `www.` host with no scheme in front of it. 8 descriptions in the
    // corpus write their link this way, and before VEN-1004 every one of
    // them rendered as unclickable text.
    if (allowLinks && (ch === 'w' || ch === 'W') && startsHost(src[i - 1])) {
      const url = wwwAutolinkAt(src, i)
      // http, not https: a host that serves only plaintext fails outright
      // under https, while an https-only host redirects. GFM's own www
      // autolink makes the same choice.
      const href = url ? safeDescriptionHref(`http://${url}`) : undefined
      if (href && url) {
        node({ kind: 'link', href, children: [{ kind: 'text', text: url }] })
        i += url.length
        continue
      }
    }

    // A bare mail address, matched where it starts rather than at its `@`:
    // by the time the `@` is reached a `_` or `*` in the local part has
    // already flushed the buffer and been tokenized as a delimiter, so
    // reading the local part back off `text` would have published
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

// Trailing sentence punctuation belongs to the sentence, not the url. A
// closing paren is kept when the url opened one, so a Wikipedia-style
// `A_(b)` link survives.
//
// `*` and `_` are in the set for the same reason GFM puts them there: in
// `**Tickets: https://example.com/x**` the markers are the author's emphasis,
// and swallowing them both breaks the href and strands the `**` on screen
// with no closer to pair with.
// `>` is here because a url is only ever *followed* by one in this corpus's
// prose, never ended by one — and `<https://x>` that the angle-bracket branch
// did not claim would otherwise carry its bracket into the href.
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

// Flat character classes on purpose, like AUTOLINK_RE: a sticky match that
// cannot backtrack, with the host grammar checked afterwards in plain code.
// A nested-quantifier host pattern is the standard way to turn a long run of
// letters in an untrusted description into seconds of CPU.
// Bounded, and only the host: a position that is not one has to cost the
// bound rather than the rest of the description. `[^\s<]+` here instead —
// which is what the scheme autolink can afford, because it *succeeds* and
// advances — turned `'(www.a'.repeat(n)` (no whitespace to stop the match, no
// host to validate) into a full re-read from every `w`: 14s at 120 KB, on the
// SSR path of a public page.
const WWW_HOST_RE = /www\.[A-Za-z0-9.-]{1,253}/iy
const HOST_CHAR_RE = /[A-Za-z0-9.-]/
// Reached only once a host is real, so its own scan is paid once.
const URL_PATH_RE = /[^\s<]*/y
const HOST_LABEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/
// Flat classes again, and bounded on both sides: an unbounded `+` either side
// of the `@` would let a long run of letters in an untrusted description be
// rescanned from every position.
const MAIL_CANDIDATE_RE = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}/g
// What the standard allows in a local part, and the bound the pattern above
// shares.
const MAIL_LOCAL_MAX = 64
// Letters and digits in any script. The corpus is Swedish prose, so an
// ASCII-only boundary test (isWordChar, which the scheme autolink uses) would
// read the character before a host as punctuation half the time.
const LETTER_OR_DIGIT_RE = /[\p{L}\p{N}]/u

// Whether a host may start at this position: not mid-word, and not after one
// of the characters that make it a *piece* of a longer name ('shop.www.a.se'
// is one host, and linking its tail would point somewhere else).
function startsHost(prev: string | undefined): boolean {
  if (prev === undefined) return true
  return !LETTER_OR_DIGIT_RE.test(prev) && !'.-_@'.includes(prev)
}

// Every label of a host, checked against the DNS shape. Called on at most one
// candidate per position, over a string already bounded by the scan above.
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

// The scheme-less url starting here, or undefined when this is not one.
//
// Three labels minimum (`www.`, a name, a tld): a bare `www.se` is a tld
// nobody typed as a link, and treating it as one turns prose into an anchor
// that goes nowhere.
function wwwAutolinkAt(src: string, from: number): string | undefined {
  WWW_HOST_RE.lastIndex = from
  const match = WWW_HOST_RE.exec(src)
  if (!match) return undefined
  // The length bound can stop mid-run, and a prefix of a host is a different
  // host: `www.x.` + `ab.`×90 + `evil.com` would otherwise link the first 257
  // characters and leave the real destination as prose. Tested on the raw
  // match, before the trailing dot of a sentence is trimmed off it.
  const matchEnd = match.index + match[0].length
  if (matchEnd < src.length && HOST_CHAR_RE.test(src[matchEnd]))
    return undefined
  // A trailing dot or hyphen ends the sentence, not the host.
  const host = match[0].replace(/[.-]+$/, '')
  if (!isHostName(host, 3)) return undefined
  const next = src[from + host.length]
  // Userinfo is legal in a url and absent from every link anyone writes in
  // prose — and 'www.real.se@evil.example' reads as the first host while
  // navigating to the second.
  if (next === '@') return undefined
  // A `:` is a port only when a number follows. Otherwise it is the colon of
  // a sentence ("Mer info: www.venue.se: biljetter"), and bailing on it threw
  // the whole link away where the scheme autolink would have trimmed it.
  if (next === ':') {
    return /[0-9]/.test(src[from + host.length + 1] ?? '') ? undefined : host
  }
  if (next !== '/' && next !== '?' && next !== '#') return host
  URL_PATH_RE.lastIndex = from + host.length
  const path = URL_PATH_RE.exec(src)
  return trimAutolinkTail(host + (path ? path[0] : ''))
}

// Every mail address in the string, keyed by the index it starts at. One
// global pass of a flat pattern, then the parts are checked in plain code —
// the same division of labour the www scan uses, and for the same reason.
function mailAddresses(src: string): Map<number, string> | null {
  if (!src.includes('@')) return null
  const found = new Map<number, string>()
  MAIL_CANDIDATE_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = MAIL_CANDIDATE_RE.exec(src)) !== null) {
    // The boundary is judged where the match begins, before the separators
    // below are trimmed: a match that begins mid-word begins there because
    // the local part ran past its bound, and that is not an address anyone
    // receives mail at.
    const prev = match.index > 0 ? src[match.index - 1] : undefined
    if (!startsHost(prev)) continue
    // A path separator in front of it means this `@` is inside a url, where
    // `shop.x.se/u@v.se` is one destination and not an address.
    if (prev !== undefined && '/?#'.includes(prev)) continue
    // The domain bound can stop mid-host, and a prefix of a domain is a
    // different one — the same reason wwwAutolinkAt refuses a cut run.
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

// Every `[` in the string paired with the `]` that closes it, in one pass.
// Unmatched brackets are simply absent from the map.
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
// carries an optional title, and a regex for that backtracks badly on the
// hostile input this parser has to stay linear on.
//
// Every scan below is bounded by DESTINATION_MAX rather than by the end of
// the string, and that bound is what keeps the *scanner* linear, not just
// this function. A `(` that never closes — `'[a]('.repeat(n)` — otherwise
// reads to the end of input, fails, and gets re-read from the next `[`:
// 10s at 80 KB, on a public page's SSR. Nothing is lost by stopping early;
// a destination that long is not a URL any browser will follow, and the
// link degrades to the literal text it was written as.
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
    // Walked by index and sliced once: building the url a character at a
    // time made every rejected scan allocate as well as read.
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

// Flanking, per CommonMark: whether a run of `*`/`_` can open emphasis, close
// it, or neither. The `_` rules are the ones that matter for this corpus —
// they are what keeps `snake_case` and a trailing `house_` as text.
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
  // anything is answered in constant time instead of re-walking the stack.
  // A description of 10k unclosable openers followed by 10k closers is
  // otherwise quadratic.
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
    // A closing run spends its innermost marker first — the one that pairs
    // with the opener nearest the top of the stack.
    if (token.close) sizes.reverse()

    for (const len of sizes) {
      if (token.close && (open.get(`${token.char}${len}`) ?? 0) > 0) {
        closeFrame(stack, root, token.char, len, bump)
        continue
      }
      // Past the depth cap a marker is text. Emphasis nested thousands deep
      // is not prose anyone wrote, and the tree it builds is walked
      // recursively here and again by the renderer — deep enough is a blown
      // stack during SSR.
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

  // Whatever never closed was never markup. Drained in one pass rather than
  // by bubbling the deepest frame up through each of its parents: a surviving
  // frame's own nodes are all written before the frame above it opens, so
  // stack order *is* document order, and appending once is linear where
  // re-copying each level was quadratic.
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
  // Appended one at a time, not spread: `push(...nodes)` passes every node as
  // an argument, and a long enough description overruns the argument limit
  // and throws where it should merely render.
  for (const node of frame.out) target.push(node)
}

// Escapes, dropped markup and plain runs all arrive as separate text nodes;
// joining them keeps the rendered output (and the assertions about it) from
// depending on where the scanner happened to stop.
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
      // A rule is a visual divider with no text to stand in for it, and the
      // blank line between its neighbours already says what it said.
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
          // An autolink is its own label; repeating the url would double it.
          // That includes the two the parser had to supply a scheme for — a
          // reader of 'www.x.se (http://www.x.se)' learns nothing from the
          // parenthesis.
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
