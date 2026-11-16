import { describe, expect, it } from 'vitest'
import { defaultTranslator as t } from '#/lib/i18n/translate'
import { feedEmptyHint, feedScopeNote, visibleTopics } from './feed'

describe('visibleTopics', () => {
  const tags = ['jazz', 'noise', 'music', 'opera']

  it('shows the first page', () => {
    expect(visibleTopics(tags, 2, [])).toEqual(['jazz', 'noise'])
  })

  it('keeps active tags from beyond the page reachable', () => {
    expect(visibleTopics(tags, 2, ['Opera', 'music'])).toEqual([
      'jazz',
      'noise',
      'music',
      'opera',
    ])
  })

  it('does not repeat an active tag already on the page', () => {
    expect(visibleTopics(tags, 2, ['noise'])).toEqual(['jazz', 'noise'])
  })

  it('adds nothing for an active tag the feed does not carry', () => {
    expect(visibleTopics(tags, 2, ['polka'])).toEqual(['jazz', 'noise'])
  })
})

describe('feedScopeNote (VEN-1017)', () => {
  it('says nothing about a healthy feed', () => {
    expect(feedScopeNote(t, false)).toBeNull()
  })

  it('owns up to the missing friend leg rather than claiming it', () => {
    // A friend walk failed. The feed still has the viewer's own two legs, so it
    // renders — but it must not go on describing a leg it dropped, and on a
    // phone this line is the only place that can say so.
    const note = feedScopeNote(t, true)
    expect(note).toContain('couldn’t be loaded')
    expect(note).toContain('friends')
  })

  it('does not inventory what survived, which the cards can contradict', () => {
    // The two friend legs fail independently (VEN-1086): a getRelationships
    // failure costs the events friends are going to while leaving the ones they
    // are putting on, badged "Friends".
    expect(feedScopeNote(t, true)).not.toContain('venues you follow')
  })

  it('does not promise friends’ events in the empty state it just retracted', () => {
    // The two lines render inches apart, and below lg they are the whole page:
    // "friend activity couldn't be loaded" over "friends' events show up here
    // too" retracts itself.
    expect(feedEmptyHint(t, false)).toContain('Bluesky friends')
    expect(feedEmptyHint(t, true)).toBe('')
  })

  it('names both friend legs in the empty state (VEN-1086)', () => {
    // Or a viewer who follows a band but no venues reads "nothing here" as
    // "nothing to come".
    const hint = feedEmptyHint(t, false)
    expect(hint).toContain('going to')
    expect(hint).toContain('putting on')
  })
})
