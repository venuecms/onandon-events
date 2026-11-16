import { useState } from 'react'
import { TagChipButton } from '#/components/event-chrome'
import { Button } from '#/components/ui/button'
import { COLUMN_TITLE, COLUMN_TITLE_GAP } from '#/lib/layout'
import { visibleTopics } from '#/lib/curation/feed'
import { tagKey } from '#/lib/onboarding/first-run'
import { useTranslate } from '#/lib/i18n/context'
import type { ReactNode } from 'react'

// Published tags rather than a fixed taxonomy. The heading names three kinds of
// thing, but atproto calendar records carry one undifferentiated tag list, so
// one cloud is all there is to draw.
export function TopicCloud({
  children,
  footer,
}: {
  children: ReactNode
  footer?: ReactNode
}) {
  const t = useTranslate()
  return (
    <section
      aria-label={t('discovery.topicsLabel')}
      className={`flex flex-col ${COLUMN_TITLE_GAP}`}
    >
      <h2 className={COLUMN_TITLE}>{t('discovery.topics')}</h2>
      <div className="flex flex-wrap gap-1.5">{children}</div>
      {footer}
    </section>
  )
}

/**
 * The cloud as a filter control: `page` chips at a time over a feed the
 * selected ones narrow. Shared by the discovery rail and All Events' tag
 * column, which differ only in where the tags come from and how many fit.
 */
export function TopicChips({
  tags,
  activeTags,
  page,
  onToggle,
}: {
  tags: readonly string[]
  activeTags: readonly string[]
  page: number
  onToggle: (tag: string) => void
}) {
  const t = useTranslate()
  const [count, setCount] = useState(page)
  return (
    <TopicCloud
      footer={
        count < tags.length ? (
          <Button
            type="button"
            variant="link"
            className="self-start px-0 text-foreground"
            onClick={() => setCount((shown) => shown + page)}
          >
            {t('common.showMore')}
          </Button>
        ) : null
      }
    >
      {visibleTopics(tags, count, activeTags).map((tag) => (
        <TagChipButton
          key={tag}
          tag={tag}
          active={activeTags.some((active) => tagKey(active) === tagKey(tag))}
          onClick={() => onToggle(tag)}
        />
      ))}
    </TopicCloud>
  )
}
