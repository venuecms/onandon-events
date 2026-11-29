import { Link } from '@tanstack/react-router'
import { ExternalLink } from 'lucide-react'
import {
  EXTERNAL_LINK_GLYPH_CLASS,
  MUTED_LINK_CLASS,
  NAME_LINK_CLASS,
} from '#/lib/display'
import { isDid } from '#/lib/url'
import { cn } from '#/lib/utils'
import { useTranslate } from '#/lib/i18n/context'
import type { EventVenueLine } from '#/lib/venues/profile'

// Only the account links: /venues/$did is the publishing repo's page, which may
// be an aggregator's.
export function PublisherCredit({
  did,
  venue,
}: {
  did: string
  venue: EventVenueLine
}) {
  const t = useTranslate()
  if (!isDid(did)) return null
  // The outbound glyph is gated on the sentence actually linking somewhere.
  const linked = Boolean(venue.account) || !venue.name
  // Inline flow, not flex with gap: the parts need real spaces to copy, search
  // and read as words.
  return (
    <span className="text-sm wrap-anywhere text-muted-foreground">
      {linked ? (
        <ExternalLink
          className={cn(
            EXTERNAL_LINK_GLYPH_CLASS,
            'mr-1.5 inline align-[-0.1875em]',
          )}
          aria-hidden
        />
      ) : null}
      {venue.name || venue.account ? (
        <>
          {t('publisher.listedBy')}{' '}
          {venue.name ? (
            <span className="font-semibold text-foreground">{venue.name}</span>
          ) : null}
          {venue.name && venue.account ? ` ${t('publisher.via')} ` : null}
          {venue.account ? (
            <Link
              to="/venues/$did"
              params={{ did }}
              className={cn(NAME_LINK_CLASS, 'font-semibold text-foreground')}
            >
              {venue.account}
            </Link>
          ) : null}
        </>
      ) : (
        <Link to="/venues/$did" params={{ did }} className={MUTED_LINK_CLASS}>
          {t('venue.page')}
        </Link>
      )}
    </span>
  )
}
