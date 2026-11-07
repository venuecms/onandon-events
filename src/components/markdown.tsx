import { memo, useMemo } from 'react'
import { parseMarkdown } from '#/lib/markdown'
import { cn } from '#/lib/utils'
import type { MdBlock, MdInline, MdLinkFacet } from '#/lib/markdown'
import type { ReactNode } from 'react'

// Renders a record's `description` — see lib/markdown.ts for why that text
// has to be parsed at all, and for the plain-text-first semantics this
// styling has to agree with.
//
// Styled against the app's own tokens rather than @tailwindcss/typography's
// `prose`: prose brings its own colour scale, which would have to be fought
// back to these tokens in both the dark default and the light listing theme.
// The type scale deliberately matches what the event page used before, so a
// description with no markup in it looks exactly as it did.
//
// Every node here is a React element. There is no HTML-string seam, so the
// angle brackets and quotes in an untrusted description are escaped by React
// and an `href` only ever holds a value lib/markdown.ts already ran through
// safeHref.

// `white-space: pre-wrap` is load-bearing, not cosmetic: the parser keeps the
// hand indentation the corpus uses for sub-items, and HTML would otherwise
// collapse it straight back out. Hard breaks are real <br/> elements, so
// there are no newlines left in these text runs for pre-wrap to double up on.
const TEXT_BLOCK = 'whitespace-pre-wrap wrap-anywhere'

// Type size and colour live on the root so a block that sets its own — the
// blockquote's dimmed text — actually wins. Set per-paragraph they tied with
// the quote's class and the quote lost. PROSE_LINE_HEIGHT (display.ts)
// restates text-base leading-relaxed in pixels — keep the two in step.
const ROOT_TEXT = 'text-base leading-relaxed text-foreground/90'
const ROOT = `flex flex-col gap-4 ${ROOT_TEXT}`
// The clamped root (see clampLines below): -webkit-box is a display of its
// own, so the flex gap is swapped for the same rhythm in margins — built as
// its own string rather than merged over ROOT, where flex-col and gap-4
// would survive tailwind-merge and Firefox honours gap inside -webkit-box,
// doubling the block spacing.
const CLAMPED_ROOT = `block space-y-4 ${ROOT_TEXT}`

// A description's own headings start at h3: the page owns h1 (the event or
// venue name) and h2 (its sections), and a record must not be able to
// outrank them in the document outline.
const HEADING_TAGS = ['h3', 'h4', 'h5', 'h6'] as const
const HEADING_CLASS = cn(
  TEXT_BLOCK,
  'font-display font-bold leading-snug text-foreground',
)
// Only the first step is larger than the prose, and nothing is smaller than
// it: a subheading set below body size reads as a caption, not a heading.
const HEADING_SIZES = [
  'text-lg',
  'text-base',
  'text-base',
  'text-base',
] as const

const LINK_CLASS =
  'wrap-anywhere underline decoration-foreground/40 underline-offset-2 transition hover:text-foreground'

const CODE_CLASS = 'rounded-none bg-secondary px-1 py-0.5 text-[0.9em]'

// Memoized on (source, facets, className): the event page re-renders on every
// RSVP and curation toggle, and the description is the longest string on it —
// there is no reason to re-parse 7 KB of prose because a button changed. The
// facets array comes straight off the cached event, so its identity is as
// stable as the source string's.
export const Markdown = memo(function Markdown({
  source,
  facets,
  className,
  clampLines,
}: {
  source: string
  // The links the text does not spell out (VEN-1004); see lib/markdown.ts.
  facets?: Array<MdLinkFacet>
  className?: string
  // Truncate to this many lines, with -webkit-line-clamp's own ellipsis —
  // the event page caps its description to the cover's measured height
  // (see EventDescription), so the count arrives at runtime and the
  // declarations land as inline style. A primitive on purpose: a style
  // object here would defeat the memo below from outside. The count is in
  // lines of the body prose, so a clamped box with headings or several
  // blocks runs a little past count × line-height — the cap is a fit to
  // the eye, not an equation.
  clampLines?: number
}) {
  // Cached per (source, facets): the clamp count changes with every cover
  // measurement, and a re-render over that primitive must not re-parse the
  // longest string on the page.
  const blocks = useMemo(() => parseMarkdown(source, facets), [source, facets])
  // A description of nothing but whitespace renders no container either, so a
  // caller can lay this out with a gap and not get an empty row.
  if (!blocks.length) return null
  return (
    <div
      className={cn(clampLines !== undefined ? CLAMPED_ROOT : ROOT, className)}
      style={
        clampLines !== undefined
          ? {
              display: '-webkit-box',
              WebkitBoxOrient: 'vertical',
              WebkitLineClamp: clampLines,
              overflow: 'hidden',
            }
          : undefined
      }
    >
      {blocks.map((block, i) => (
        <Block key={i} block={block} />
      ))}
    </div>
  )
})

function Block({ block }: { block: MdBlock }) {
  switch (block.kind) {
    case 'paragraph':
      return (
        <p className={TEXT_BLOCK}>
          <Inlines nodes={block.children} />
        </p>
      )

    case 'heading': {
      const depth = Math.min(block.level, HEADING_TAGS.length) - 1
      const Tag = HEADING_TAGS[depth]
      return (
        <Tag className={cn(HEADING_CLASS, HEADING_SIZES[depth])}>
          <Inlines nodes={block.children} />
        </Tag>
      )
    }

    case 'list': {
      const items = block.items.map((item, i) => (
        <li key={i} className={TEXT_BLOCK}>
          <Inlines nodes={item} />
        </li>
      ))
      const listClass = 'flex flex-col gap-1 pl-5'
      return block.ordered ? (
        <ol start={block.start} className={cn(listClass, 'list-decimal')}>
          {items}
        </ol>
      ) : (
        <ul className={cn(listClass, 'list-disc')}>{items}</ul>
      )
    }

    case 'quote':
      return (
        <blockquote className="flex flex-col gap-3 border-l-2 border-border pl-4 text-foreground/75">
          {block.children.map((child, i) => (
            <Block key={i} block={child} />
          ))}
        </blockquote>
      )

    case 'code-block':
      return (
        <pre className="overflow-x-auto rounded-md bg-secondary p-3 text-sm text-secondary-foreground">
          <code>{block.text}</code>
        </pre>
      )

    case 'rule':
      return <hr className="border-border/60" />
  }
}

function Inlines({ nodes }: { nodes: Array<MdInline> }) {
  return (
    <>
      {nodes.map((node, i) => (
        <Inline key={i} node={node} />
      ))}
    </>
  )
}

function Inline({ node }: { node: MdInline }): ReactNode {
  switch (node.kind) {
    case 'text':
      return node.text
    case 'break':
      return <br />
    case 'code':
      return <code className={CODE_CLASS}>{node.text}</code>
    case 'strong':
      return (
        <strong>
          <Inlines nodes={node.children} />
        </strong>
      )
    case 'em':
      return (
        <em>
          <Inlines nodes={node.children} />
        </em>
      )
    case 'link': {
      // A description's web links point off this app by construction, and the
      // destination came out of someone else's repo — so they leave in a new
      // tab and carry no referrer, as every other untrusted link here does.
      // A `mailto:` is handed to the mail client instead, and opening a tab
      // for it leaves an empty one behind.
      // Case-insensitive: a facet uri reaches the href verbatim, and the
      // autolink patterns accept `HTTPS://` too — matched case-sensitively,
      // exactly those links lost both guarantees.
      const web = /^https?:/i.test(node.href)
      return (
        <a
          href={node.href}
          target={web ? '_blank' : undefined}
          rel={web ? 'noreferrer' : undefined}
          className={LINK_CLASS}
        >
          <Inlines nodes={node.children} />
        </a>
      )
    }
  }
}
