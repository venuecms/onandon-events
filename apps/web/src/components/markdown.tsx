import { memo, useMemo } from 'react'
import { parseMarkdown } from '#/lib/markdown'
import { cn } from '#/lib/utils'
import type { MdBlock, MdInline, MdLinkFacet } from '#/lib/markdown'
import type { ReactNode } from 'react'

// Every node is a React element, so untrusted text is escaped and hrefs have
// been through safeHref.

// `pre-wrap` keeps the corpus's hand indentation for sub-items.
const TEXT_BLOCK = 'whitespace-pre-wrap wrap-anywhere'

// On the root so a block that sets its own (the blockquote) wins.
const ROOT_TEXT = 'text-base leading-relaxed text-foreground/90'
const ROOT = `flex flex-col gap-4 ${ROOT_TEXT}`

// The page owns h1 and h2; a record must not outrank them.
const HEADING_TAGS = ['h3', 'h4', 'h5', 'h6'] as const
const HEADING_CLASS = cn(
  TEXT_BLOCK,
  'font-display font-bold leading-snug text-foreground',
)
const HEADING_SIZES = [
  'text-lg',
  'text-base',
  'text-base',
  'text-base',
] as const

const LINK_CLASS =
  'wrap-anywhere underline decoration-foreground/40 underline-offset-2 transition hover:text-foreground'

const CODE_CLASS = 'rounded-none bg-secondary px-1 py-0.5 text-[0.9em]'

export const Markdown = memo(function Markdown({
  source,
  facets,
  className,
}: {
  source: string
  facets?: Array<MdLinkFacet>
  className?: string
}) {
  const blocks = useMemo(() => parseMarkdown(source, facets), [source, facets])
  if (!blocks.length) return null
  return (
    <div className={cn(ROOT, className)}>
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
      // Web links leave in a new tab with no referrer; a `mailto:` must not open a tab.
      // Case-insensitive: facet uris and autolinks can be `HTTPS://`.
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
