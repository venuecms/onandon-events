// The card a reader sees instead of the page when a link to it is pasted
// somewhere else, plus the document's own title and description — the same
// strings, so they are written in one place.
//
// Overriding needs nothing from this module: HeadContent dedupes meta by
// `name`/`property` with the deepest match winning, so an event page's
// `og:title` replaces the root's while the `og:site_name` it has no opinion
// about is inherited.

import { BRAND_NAME } from '#/lib/brand'
import { eventCoverCandidates } from '#/lib/display'
import { markdownToPlainText } from '#/lib/markdown'
import { MEDIA_PROXY_PREFIX, mediaUpstreamHref } from '#/lib/media/url'
import type { AnyRouteMatch } from '@tanstack/react-router'
import type { Translator } from '#/lib/i18n/translate'
import type { VenueEvent } from '#/lib/events/types'

export type ShareCard = {
  /** `og:title`: the headline alone. The brand is `og:site_name`'s job. */
  heading: string
  /** The document title, which is where the brand does belong. */
  title: string
  /**
   * Absent when the page has nothing of its own to say: a tag this builder
   * omits is one the root's card still provides.
   */
  description?: string
  type: 'website' | 'article'
  image?: { url: string; alt: string }
}

/** The shape a route's `head` returns as its `meta`. */
type MetaTags = NonNullable<AnyRouteMatch['meta']>

/**
 * The card as the tags a crawler reads.
 *
 * Every tag carries exactly one of `title`, `name` or `property`, which is
 * the attribute a deeper route overrides it by.
 */
export function shareCardTags(card: ShareCard): MetaTags {
  const tags: MetaTags = [
    { title: card.title },
    { property: 'og:title', content: card.heading },
    { property: 'og:type', content: card.type },
    { property: 'og:site_name', content: BRAND_NAME },
    {
      name: 'twitter:card',
      content: card.image ? 'summary_large_image' : 'summary',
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
    // An `og:image:alt=""` is read out as an empty description where the
    // absent attribute lets the client say "image" instead.
    if (card.image.alt) {
      tags.push({ property: 'og:image:alt', content: card.image.alt })
    }
  }
  return tags
}

/**
 * The site's card, which every page starts from.
 *
 * Translated for the reason `<meta name="description">` is (VEN-1096), and it
 * is the same string.
 */
export function siteShareCard(t: Translator): ShareCard {
  // The brand *and* the tagline as the headline, unlike an event's: with the
  // name alone the card reads "on+on" twice over og:site_name and says
  // nothing about what the site is.
  const title = `${BRAND_NAME} — ${t('meta.tagline')}`
  return {
    heading: title,
    title,
    description: t('meta.description'),
    type: 'website',
  }
}

/**
 * One event's card: its name, the start of its description, its poster.
 *
 * Untranslated by construction — every field is the publisher's own prose, in
 * the language a reader of the page sees it in.
 */
export function eventShareCard(event: VenueEvent): ShareCard {
  const name = event.name.trim()
  return {
    // A record may publish an empty name, and the page's own <h1> is blank
    // when it does; the brand beats offering a reader a dangling dash.
    heading: name || BRAND_NAME,
    title: name ? `${name} — ${BRAND_NAME}` : BRAND_NAME,
    description: shareDescription(event.description, event.descriptionFacets),
    type: 'article',
    image: shareImage(event),
  }
}

/** About what a card prints before it truncates; Twitter is the tightest. */
const SHARE_DESCRIPTION_MAX = 200

const DANGLING_PUNCTUATION = /[\s,;:.!?\-–—]+$/

/**
 * The start of a description, as one line of plain text.
 *
 * Flattened markdown for the reason the calendar export gives: a card has
 * nowhere to render markup, and the facets carry the urls a bare label loses.
 * Newlines go with it — a lineup written one name per line is a column of
 * blank space in a card that prints one paragraph.
 */
export function shareDescription(
  source: string | undefined,
  facets?: VenueEvent['descriptionFacets'],
): string | undefined {
  if (!source) return undefined
  const plain = markdownToPlainText(source, facets).replace(/\s+/g, ' ').trim()
  if (!plain) return undefined
  return clampWords(plain, SHARE_DESCRIPTION_MAX)
}

/**
 * `text` cut to `max` characters at a word boundary, with an ellipsis for the
 * part that is missing. Counted in code points, since half an emoji is a
 * replacement glyph.
 */
function clampWords(text: string, max: number): string {
  const points = Array.from(text)
  if (points.length <= max) return text
  const head = points.slice(0, max)
  // Searched in the same units as `max`, so the branch below turns on where
  // the space is in the snippet rather than on how wide its characters are.
  const boundary = head.lastIndexOf(' ')
  // A single long token — a pasted url — is cut mid-word instead, since
  // backing up to the space before it would throw the snippet away.
  const cut = (boundary > max / 2 ? head.slice(0, boundary) : head).join('')
  return `${cut.replace(DANGLING_PUNCTUATION, '')}…`
}

/**
 * The hero's candidates as a crawler can fetch them. Its step-down on a dead
 * blob has no equivalent here — nothing observes a crawler's fetch — so this
 * is the first usable candidate.
 */
function shareImage(event: VenueEvent): ShareCard['image'] {
  for (const candidate of eventCoverCandidates(event, 'feed_fullsize')) {
    const url = crawlableHref(candidate.url)
    if (url) return { url, alt: candidate.alt }
  }
  return undefined
}

/** An absolute url for an `<img src>`, or undefined where there is none. */
function crawlableHref(href: string): string | undefined {
  if (href.startsWith('https://')) return href
  // A card needs a url with a host in it, and the media proxy's path has
  // none. Pointed back upstream rather than at this origin, which the app
  // cannot name from the browser half of `head`: the policy the proxy exists
  // for governs what a browser will *paint*, and a crawler fetching the image
  // server-side is not subject to it.
  return href.startsWith(MEDIA_PROXY_PREFIX)
    ? mediaUpstreamHref(href)
    : undefined
}
