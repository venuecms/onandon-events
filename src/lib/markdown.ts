import { safeHref } from './url'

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
// through safeHref, and one that fails it leaves no href behind at all.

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

export function parseMarkdown(source: string): Array<MdBlock> {
  return parseBlocks(source.replace(/\r\n?/g, '\n').split('\n'), 0)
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
        const href = safeHref(angle[1])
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
          const href = safeHref(dest.url)
          if (ch === '!') {
            // Images are not rendered: a description comes from an arbitrary
            // repo, and loading its remote asset would both leak the reader's
            // IP to it and let it dictate page weight. The alt text (or the
            // url, when there is none) becomes a link to the source instead.
            const alt = inner.trim()
            if (href) {
              node({
                kind: 'link',
                href,
                children: [{ kind: 'text', text: alt || href }],
              })
            } else if (alt) {
              text += alt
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
        const href = url ? safeHref(url) : undefined
        if (href) {
          node({ kind: 'link', href, children: [{ kind: 'text', text: url }] })
          i += url.length
          continue
        }
      }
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

function findBacktickRun(src: string, from: number, len: number): number {
  let i = from
  while (i < src.length) {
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
const AUTOLINK_TAIL = '.,;:!?\'"*_~'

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
export function markdownToPlainText(source: string): string {
  return parseMarkdown(source).map(blockToPlain).filter(Boolean).join('\n\n')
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
          return label === node.href ? label : `${label} (${node.href})`
        }
      }
    })
    .join('')
}
