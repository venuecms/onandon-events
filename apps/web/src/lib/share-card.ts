import { BRAND_NAME } from '#/lib/brand'
import { eventCoverCandidates } from '#/lib/display'
import { markdownToPlainText } from '#/lib/markdown'
import { MEDIA_PROXY_PREFIX, mediaUpstreamHref } from '#/lib/media/url'
import type { AnyRouteMatch } from '@tanstack/react-router'
import type { Translator } from '#/lib/i18n/translate'
import type { VenueEvent } from '#/lib/events/types'

export type ShareCard = {
  heading: string
  title: string
  /** Omitted when empty, so the root's description still applies. */
  description?: string
  type: 'website' | 'article'
  image?: { url: string; alt: string; square?: boolean }
}

type MetaTags = NonNullable<AnyRouteMatch['meta']>

/**
 * Each tag carries exactly one of `title`, `name` or `property`, the key
 * HeadContent dedupes and overrides by.
 */
export function shareCardTags(card: ShareCard): MetaTags {
  const tags: MetaTags = [
    { title: card.title },
    { property: 'og:title', content: card.heading },
    { property: 'og:type', content: card.type },
    { property: 'og:site_name', content: BRAND_NAME },
    {
      name: 'twitter:card',
      content:
        card.image && !card.image.square ? 'summary_large_image' : 'summary',
    },
  ]
  if (card.description) {
    tags.push(
      { name: 'description', content: card.description },
      { property: 'og:description', content: card.description },
    )
  }
  if (card.image) {
    tags.push({ property: 'og:image', content: card.image.url })
    // An empty alt is read out as an empty description; an absent one isn't.
    if (card.image.alt) {
      tags.push({ property: 'og:image:alt', content: card.image.alt })
    }
  }
  return tags
}

const SITE_SHARE_IMAGE = '/icon-maskable-512.png'

/** Without an origin there is no image: a crawler can't resolve a rooted path. */
export function siteShareCard(t: Translator, origin?: string): ShareCard {
  // Name and tagline: the name alone would just repeat og:site_name.
  const title = `${BRAND_NAME} — ${t('meta.tagline')}`
  return {
    heading: title,
    title,
    description: t('meta.description'),
    type: 'website',
    image: origin
      ? { url: `${origin}${SITE_SHARE_IMAGE}`, alt: BRAND_NAME, square: true }
      : undefined,
  }
}

export function eventShareCard(event: VenueEvent): ShareCard {
  const name = event.name.trim()
  return {
    heading: name || BRAND_NAME,
    title: name ? `${name} — ${BRAND_NAME}` : BRAND_NAME,
    description: shareDescription(event.description, event.descriptionFacets),
    type: 'article',
    image: shareImage(event),
  }
}

const SHARE_DESCRIPTION_MAX = 200

const DANGLING_PUNCTUATION = /[\s,;:.!?\-–—]+$/

/** Flattened to one line of plain text: a card renders no markup or newlines. */
export function shareDescription(
  source: string | undefined,
  facets?: VenueEvent['descriptionFacets'],
): string | undefined {
  if (!source) return undefined
  const plain = markdownToPlainText(source, facets).replace(/\s+/g, ' ').trim()
  if (!plain) return undefined
  return clampWords(plain, SHARE_DESCRIPTION_MAX)
}

/** Counted in code points, since half an emoji is a replacement glyph. */
function clampWords(text: string, max: number): string {
  const points = Array.from(text)
  if (points.length <= max) return text
  const head = points.slice(0, max)
  const boundary = head.lastIndexOf(' ')
  // A single long token (a pasted url) is cut mid-word rather than dropped.
  const cut = (boundary > max / 2 ? head.slice(0, boundary) : head).join('')
  return `${cut.replace(DANGLING_PUNCTUATION, '')}…`
}

/** The first usable candidate: a crawler's failed fetch can't fall back. */
function shareImage(event: VenueEvent): ShareCard['image'] {
  for (const candidate of eventCoverCandidates(event, 'feed_fullsize')) {
    const url = crawlableHref(candidate.url)
    if (url) return { url, alt: candidate.alt }
  }
  return undefined
}

function crawlableHref(href: string): string | undefined {
  if (href.startsWith('https://')) return href
  // Crawlers need an absolute url, and the proxy's policy only governs browsers,
  // so point proxied media back upstream.
  return href.startsWith(MEDIA_PROXY_PREFIX)
    ? mediaUpstreamHref(href)
    : undefined
}
