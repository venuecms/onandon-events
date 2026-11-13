import { describe, expect, it } from 'vitest'
import type * as z from 'zod'
import {
  accountRefInputSchema,
  claimInputInputSchema,
  discoveryPrefsInputSchema,
  discoveryPrefsPatchInputSchema,
  earlierInputInputSchema,
  eventFiltersInputSchema,
  eventRefInputSchema,
  eventsRequestInputSchema,
  facetRequestInputSchema,
  followInputInputSchema,
  followPackInputInputSchema,
  followSuggestionsInputInputSchema,
  loginInputInputSchema,
  rsvpInputInputSchema,
  saveInputInputSchema,
  urlFiltersInputSchema,
  venueEventsRequestInputSchema,
  venueRefInputSchema,
} from './index.ts'
import { LEGACY_COERCERS } from './legacy.ts'
import type { LegacyCoercerName } from './legacy.ts'

// The coercers these schemas replaced were deliberately lenient, and nothing
// about `?lat=52.5` arriving as a number rather than a string is inferable
// from the schema alone. So every input below is run through both and the
// outcomes compared, which is the only thing that makes replacing them safe.
//
// `expect` says what relationship is being asserted:
//   'same'        — both produce a value, deep-equal.
//   'both-reject' — both refuse the input. The messages are NOT compared: a
//                   schema rejects with a ZodError where the coercer threw a
//                   sentence, and no UI reads either (see venue-actions.tsx,
//                   which mirrors the claim validation client-side precisely
//                   so the server's wording stays on the server).
//
// Every input below falls into one of those two. There is no third 'the new
// one is different here' bucket because nothing needed one — the only
// behaviour change is the shared non-object rule asserted separately below.
type Case = {
  name: string
  input: unknown
  expect: 'same' | 'both-reject'
}

type Suite = {
  coercer: LegacyCoercerName
  schema: z.ZodType
  cases: Case[]
}

const DID = 'did:plc:7iza6de2dwap2sbkpav7c6c6'
const DID2 = 'did:plc:oky5czdrnfjpqslsw2a5iclo'

// Every schema rejects a non-object, where the coercers variously threw a
// TypeError, threw their own sentence, or indexed into the value and produced
// something degenerate. Shared because it is the same decision in all of
// them — see ./schema.ts.
const NON_OBJECTS: Array<{ name: string; input: unknown }> = [
  { name: 'null', input: null },
  { name: 'undefined', input: undefined },
  { name: 'a string', input: 'did:plc:x' },
  { name: 'a number', input: 7 },
  { name: 'an array', input: [] },
]

const SUITES: Suite[] = [
  {
    coercer: 'toUrlFilters',
    schema: urlFiltersInputSchema,
    cases: [
      { name: 'empty', input: {}, expect: 'same' },
      {
        name: 'plain strings',
        input: { q: 'drone', mode: 'inperson' },
        expect: 'same',
      },
      { name: 'trims', input: { q: '  drone  ' }, expect: 'same' },
      {
        name: 'drops the all sentinel',
        input: { mode: 'all' },
        expect: 'same',
      },
      { name: 'drops empty strings', input: { q: '   ' }, expect: 'same' },
      // The router parses search params with JSON.parse, so these are the
      // shapes a real URL produces.
      { name: 'numeric q from JSON.parse', input: { q: 2026 }, expect: 'same' },
      { name: 'boolean q from JSON.parse', input: { q: true }, expect: 'same' },
      {
        name: 'non-finite number',
        input: { q: Number.POSITIVE_INFINITY },
        expect: 'same',
      },
      { name: 'NaN', input: { q: Number.NaN }, expect: 'same' },
      { name: 'a single tag', input: { tag: 'drone' }, expect: 'same' },
      {
        name: 'several tags',
        input: { tag: ['drone', 'noise'] },
        expect: 'same',
      },
      {
        name: 'tags deduped case-insensitively',
        input: { tag: ['Drone', 'drone', 'DRONE'] },
        expect: 'same',
      },
      {
        name: 'tags past the cap',
        input: { tag: Array.from({ length: 60 }, (_, i) => `t${i}`) },
        expect: 'same',
      },
      {
        name: 'tag array of junk',
        input: { tag: [null, {}, ''] },
        expect: 'same',
      },
      {
        name: 'drops geo params',
        input: { lat: 52.5, lng: 13.4, radius: 25, city: 'Berlin' },
        expect: 'same',
      },
      {
        name: 'ignores unknown keys',
        input: { nope: 'x', q: 'drone' },
        expect: 'same',
      },
      { name: 'object-valued param', input: { q: { a: 1 } }, expect: 'same' },
      { name: 'array-valued q', input: { q: ['a'] }, expect: 'same' },
    ],
  },
  {
    coercer: 'toEventFilters',
    schema: eventFiltersInputSchema,
    cases: [
      { name: 'empty', input: {}, expect: 'same' },
      {
        name: 'numeric geo',
        input: { lat: 52.52, lng: 13.405, radius: 25 },
        expect: 'same',
      },
      {
        name: 'string geo',
        input: { lat: '52.52', lng: '13.405', radius: '25' },
        expect: 'same',
      },
      {
        name: 'whitespace-padded geo',
        input: { lat: ' 52.52 ' },
        expect: 'same',
      },
      { name: 'empty-string geo', input: { lat: '' }, expect: 'same' },
      { name: 'unparseable geo', input: { lat: 'north' }, expect: 'same' },
      {
        name: 'array geo is rejected, not Number()d',
        input: { lat: [], lng: [52.5] },
        expect: 'same',
      },
      {
        name: 'non-finite geo',
        input: { lat: Number.POSITIVE_INFINITY },
        expect: 'same',
      },
      { name: 'exponent notation', input: { lat: '5e1' }, expect: 'same' },
      { name: 'negative radius', input: { radius: -25 }, expect: 'same' },
      { name: 'zero radius', input: { radius: 0 }, expect: 'same' },
      { name: 'city', input: { city: 'Malmö' }, expect: 'same' },
      {
        name: 'the whole set',
        input: {
          q: 'drone',
          location: 'Berghain',
          mode: 'inperson',
          tag: ['noise'],
          artist: 'Sote',
          lat: 52.5,
          lng: 13.4,
          radius: 50,
          city: 'Berlin',
        },
        expect: 'same',
      },
    ],
  },
  {
    coercer: 'toEventsRequest',
    schema: eventsRequestInputSchema,
    cases: [
      { name: 'empty', input: {}, expect: 'same' },
      {
        name: 'cursor and limit',
        input: { cursor: 'abc', limit: 20 },
        expect: 'same',
      },
      { name: 'string limit', input: { limit: '20' }, expect: 'same' },
      { name: 'junk cursor', input: { cursor: '   ' }, expect: 'same' },
      { name: 'cursor sentinel', input: { cursor: 'all' }, expect: 'same' },
      { name: 'junk limit', input: { limit: 'twenty' }, expect: 'same' },
      {
        name: 'negative limit is passed through',
        input: { limit: -5 },
        expect: 'same',
      },
      {
        name: 'filters alongside paging',
        input: { q: 'drone', cursor: 'c', limit: 10 },
        expect: 'same',
      },
    ],
  },
  {
    coercer: 'toFacetRequest',
    schema: facetRequestInputSchema,
    cases: [
      { name: 'city facet', input: { facet: 'city' }, expect: 'same' },
      {
        name: 'every kind',
        input: { facet: 'artist', q: 'so', limit: 5 },
        expect: 'same',
      },
      { name: 'trims q', input: { facet: 'tag', q: '  dr  ' }, expect: 'same' },
      {
        name: 'non-string q becomes empty',
        input: { facet: 'tag', q: 7 },
        expect: 'same',
      },
      {
        name: 'limit clamped to the max',
        input: { facet: 'tag', limit: 5000 },
        expect: 'same',
      },
      {
        name: 'limit clamped to one',
        input: { facet: 'tag', limit: 0 },
        expect: 'same',
      },
      {
        name: 'negative limit',
        input: { facet: 'tag', limit: -3 },
        expect: 'same',
      },
      {
        name: 'fractional limit truncated',
        input: { facet: 'tag', limit: 7.9 },
        expect: 'same',
      },
      {
        name: 'string limit',
        input: { facet: 'tag', limit: '12' },
        expect: 'same',
      },
      {
        name: 'unknown facet',
        input: { facet: 'venue' },
        expect: 'both-reject',
      },
      { name: 'missing facet', input: {}, expect: 'both-reject' },
      { name: 'non-string facet', input: { facet: 3 }, expect: 'both-reject' },
      {
        name: 'prototype-polluting facet',
        input: { facet: '__proto__' },
        expect: 'both-reject',
      },
    ],
  },
  {
    coercer: 'toEventRef',
    schema: eventRefInputSchema,
    cases: [
      { name: 'strings', input: { did: DID, rkey: '3k2hq7x' }, expect: 'same' },
      // String() rather than a type check, which the schema keeps: a client
      // sending a numeric rkey addresses the record it meant to.
      { name: 'numeric rkey', input: { did: DID, rkey: 123 }, expect: 'same' },
      { name: 'missing fields stringify', input: {}, expect: 'same' },
      {
        name: 'null fields stringify',
        input: { did: null, rkey: null },
        expect: 'same',
      },
      {
        name: 'untrimmed',
        input: { did: ` ${DID} `, rkey: 'r' },
        expect: 'same',
      },
    ],
  },
  {
    coercer: 'toRsvpInput',
    schema: rsvpInputInputSchema,
    cases: [
      {
        name: 'going',
        input: { did: DID, rkey: 'r', status: 'going' },
        expect: 'same',
      },
      {
        name: 'interested',
        input: { did: DID, rkey: 'r', status: 'interested' },
        expect: 'same',
      },
      {
        name: 'notgoing',
        input: { did: DID, rkey: 'r', status: 'notgoing' },
        expect: 'same',
      },
      {
        name: 'null status clears',
        input: { did: DID, rkey: 'r', status: null },
        expect: 'same',
      },
      {
        name: 'absent status clears',
        input: { did: DID, rkey: 'r' },
        expect: 'same',
      },
      {
        name: 'trims did and rkey',
        input: { did: ` ${DID} `, rkey: ' r ', status: 'going' },
        expect: 'same',
      },
      {
        name: 'knownRkey string',
        input: { did: DID, rkey: 'r', status: 'going', knownRkey: '3k2hq7x' },
        expect: 'same',
      },
      {
        name: 'knownRkey null asserts none',
        input: { did: DID, rkey: 'r', status: 'going', knownRkey: null },
        expect: 'same',
      },
      {
        name: 'empty did',
        input: { did: '', rkey: 'r', status: 'going' },
        expect: 'both-reject',
      },
      {
        name: 'whitespace did',
        input: { did: '   ', rkey: 'r' },
        expect: 'both-reject',
      },
      {
        name: 'empty rkey',
        input: { did: DID, rkey: '', status: 'going' },
        expect: 'both-reject',
      },
      {
        name: 'non-string did',
        input: { did: 7, rkey: 'r' },
        expect: 'both-reject',
      },
      // A foreign namespace ref must not be silently rewritten as one of our
      // own bare tokens.
      {
        name: 'namespaced status ref',
        input: {
          did: DID,
          rkey: 'r',
          status: 'community.lexicon.calendar.rsvp#going',
        },
        expect: 'both-reject',
      },
      {
        name: 'unknown status',
        input: { did: DID, rkey: 'r', status: 'maybe' },
        expect: 'both-reject',
      },
      {
        name: 'non-string status',
        input: { did: DID, rkey: 'r', status: 1 },
        expect: 'both-reject',
      },
      {
        name: 'malformed knownRkey',
        input: { did: DID, rkey: 'r', knownRkey: 'has spaces' },
        expect: 'both-reject',
      },
      {
        name: 'non-string knownRkey',
        input: { did: DID, rkey: 'r', knownRkey: 5 },
        expect: 'both-reject',
      },
      {
        name: 'empty knownRkey',
        input: { did: DID, rkey: 'r', knownRkey: '' },
        expect: 'both-reject',
      },
    ],
  },
  {
    coercer: 'toAccountRef',
    schema: accountRefInputSchema,
    cases: [
      { name: 'a did', input: { did: DID }, expect: 'same' },
      {
        name: 'a web did',
        input: { did: 'did:web:example.org' },
        expect: 'same',
      },
      {
        name: 'a handle',
        input: { did: 'alice.bsky.social' },
        expect: 'both-reject',
      },
      { name: 'empty', input: {}, expect: 'both-reject' },
      {
        name: 'a path-traversing did',
        input: { did: 'did:plc:a/../b' },
        expect: 'both-reject',
      },
      {
        name: 'a percent-escaped did',
        input: { did: 'did:plc:a%2Fb' },
        expect: 'both-reject',
      },
      {
        name: 'an untrimmed did',
        input: { did: ` ${DID} ` },
        expect: 'both-reject',
      },
      { name: 'a non-string did', input: { did: 5 }, expect: 'both-reject' },
      {
        name: 'uppercase method',
        input: { did: 'did:PLC:abc' },
        expect: 'both-reject',
      },
    ],
  },
  {
    coercer: 'toVenueRef',
    schema: venueRefInputSchema,
    cases: [
      { name: 'a did', input: { did: DID }, expect: 'same' },
      // Unlike toAccountRef this one trims first, and the difference is
      // load-bearing: these arrive from a route param.
      { name: 'an untrimmed did', input: { did: ` ${DID} ` }, expect: 'same' },
      {
        name: 'a handle',
        input: { did: 'alice.bsky.social' },
        expect: 'both-reject',
      },
      { name: 'empty', input: {}, expect: 'both-reject' },
      { name: 'a non-string did', input: { did: 5 }, expect: 'both-reject' },
      {
        name: 'a separator-carrying did',
        input: { did: 'did:plc:a/b' },
        expect: 'both-reject',
      },
    ],
  },
  {
    coercer: 'toVenueEventsRequest',
    schema: venueEventsRequestInputSchema,
    cases: [
      { name: 'a did', input: { did: DID }, expect: 'same' },
      {
        name: 'paging',
        input: { did: DID, cursor: 'c', limit: 10 },
        expect: 'same',
      },
      {
        name: 'string limit',
        input: { did: DID, limit: '10' },
        expect: 'same',
      },
      {
        name: 'junk cursor',
        input: { did: DID, cursor: '  ' },
        expect: 'same',
      },
      { name: 'junk limit', input: { did: DID, limit: {} }, expect: 'same' },
      {
        name: 'a bad did',
        input: { did: 'nope', cursor: 'c' },
        expect: 'both-reject',
      },
    ],
  },
  {
    coercer: 'toClaimInput',
    schema: claimInputInputSchema,
    cases: [
      {
        name: 'a name only',
        input: { did: DID, name: 'Fylkingen' },
        expect: 'same',
      },
      {
        name: 'about only',
        input: { did: DID, description: 'A room.' },
        expect: 'same',
      },
      {
        name: 'a link only',
        input: { did: DID, url: 'https://fylkingen.se' },
        expect: 'same',
      },
      {
        name: 'all three',
        input: { did: DID, name: 'F', description: 'd', url: 'http://f.se' },
        expect: 'same',
      },
      {
        name: 'blank fields alongside a name',
        input: { did: DID, name: 'F', description: '   ', url: '' },
        expect: 'same',
      },
      {
        name: 'null fields alongside a name',
        input: { did: DID, name: 'F', description: null, url: null },
        expect: 'same',
      },
      { name: 'trims', input: { did: DID, name: '  F  ' }, expect: 'same' },
      {
        name: 'a name at the cap',
        input: { did: DID, name: 'x'.repeat(120) },
        expect: 'same',
      },
      {
        name: 'all blank',
        input: { did: DID, name: '', description: '', url: '' },
        expect: 'both-reject',
      },
      { name: 'nothing but a did', input: { did: DID }, expect: 'both-reject' },
      {
        name: 'a name past the cap',
        input: { did: DID, name: 'x'.repeat(121) },
        expect: 'both-reject',
      },
      {
        name: 'about past the cap',
        input: { did: DID, description: 'x'.repeat(1001) },
        expect: 'both-reject',
      },
      {
        name: 'a link past the cap',
        input: { did: DID, url: `https://e.org/${'x'.repeat(500)}` },
        expect: 'both-reject',
      },
      {
        name: 'a non-string name',
        input: { did: DID, name: 5 },
        expect: 'both-reject',
      },
      {
        name: 'a javascript: link',
        input: { did: DID, url: 'javascript:alert(1)' },
        expect: 'both-reject',
      },
      {
        name: 'a mailto: link',
        input: { did: DID, url: 'mailto:a@b.org' },
        expect: 'both-reject',
      },
      {
        name: 'an unparseable link',
        input: { did: DID, url: 'not a url' },
        expect: 'both-reject',
      },
      {
        name: 'a bad did',
        input: { did: 'nope', name: 'F' },
        expect: 'both-reject',
      },
    ],
  },
  {
    coercer: 'toSaveInput',
    schema: saveInputInputSchema,
    cases: [
      {
        name: 'saving',
        input: { did: DID, rkey: 'r', saved: true },
        expect: 'same',
      },
      {
        name: 'unsaving',
        input: { did: DID, rkey: 'r', saved: false },
        expect: 'same',
      },
      {
        name: 'trims',
        input: { did: ` ${DID} `, rkey: ' r ', saved: true },
        expect: 'same',
      },
      {
        name: 'empty did',
        input: { did: '', rkey: 'r', saved: true },
        expect: 'both-reject',
      },
      {
        name: 'empty rkey',
        input: { did: DID, rkey: '', saved: true },
        expect: 'both-reject',
      },
      {
        name: 'missing saved',
        input: { did: DID, rkey: 'r' },
        expect: 'both-reject',
      },
      // Truthiness is not a flag: 'false' would save.
      {
        name: 'string saved',
        input: { did: DID, rkey: 'r', saved: 'true' },
        expect: 'both-reject',
      },
      {
        name: 'numeric saved',
        input: { did: DID, rkey: 'r', saved: 1 },
        expect: 'both-reject',
      },
    ],
  },
  {
    coercer: 'toFollowInput',
    schema: followInputInputSchema,
    cases: [
      {
        name: 'following',
        input: { did: DID, following: true },
        expect: 'same',
      },
      {
        name: 'unfollowing',
        input: { did: DID, following: false },
        expect: 'same',
      },
      {
        name: 'trims',
        input: { did: ` ${DID} `, following: true },
        expect: 'same',
      },
      // Not a DID check: this coercer only required a non-empty string.
      {
        name: 'a handle',
        input: { did: 'alice.bsky.social', following: true },
        expect: 'same',
      },
      {
        name: 'empty did',
        input: { did: '', following: true },
        expect: 'both-reject',
      },
      { name: 'missing following', input: { did: DID }, expect: 'both-reject' },
      {
        name: 'string following',
        input: { did: DID, following: 'yes' },
        expect: 'both-reject',
      },
    ],
  },
  {
    coercer: 'toDiscoveryPrefs',
    schema: discoveryPrefsInputSchema,
    cases: [
      {
        name: 'interests and a region',
        input: { interests: ['drone'], region: { lat: 59.33, lng: 18.07 } },
        expect: 'same',
      },
      { name: 'an empty list', input: { interests: [] }, expect: 'same' },
      {
        name: 'a null region',
        input: { interests: ['a'], region: null },
        expect: 'same',
      },
      { name: 'an absent region', input: { interests: ['a'] }, expect: 'same' },
      {
        name: 'an unreadable region',
        input: { interests: ['a'], region: { lat: 'x' } },
        expect: 'same',
      },
      {
        name: 'a 0,0 region',
        input: { interests: [], region: { lat: 0, lng: 0 } },
        expect: 'same',
      },
      {
        name: 'an out-of-bounds region',
        input: { interests: [], region: { lat: 91, lng: 0 } },
        expect: 'same',
      },
      {
        name: 'a region rounded to 4dp',
        input: {
          interests: [],
          region: { lat: 59.3293123456, lng: 18.0686987 },
        },
        expect: 'same',
      },
      {
        name: 'a region with a city',
        input: {
          interests: [],
          region: { lat: 59.33, lng: 18.07, city: ' Stockholm ' },
        },
        expect: 'same',
      },
      {
        name: 'interests deduped and capped',
        input: {
          interests: ['A', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'],
        },
        expect: 'same',
      },
      {
        name: 'an over-long interest',
        input: { interests: ['x'.repeat(65), 'ok'] },
        expect: 'same',
      },
      {
        name: 'blank interests',
        input: { interests: ['  ', 'ok'] },
        expect: 'same',
      },
      { name: 'missing interests', input: {}, expect: 'both-reject' },
      {
        name: 'null interests',
        input: { interests: null },
        expect: 'both-reject',
      },
      {
        name: 'non-array interests',
        input: { interests: 'drone' },
        expect: 'both-reject',
      },
      {
        name: 'non-string interests',
        input: { interests: [1, 2] },
        expect: 'both-reject',
      },
      {
        name: 'interests past the input bound',
        input: { interests: Array.from({ length: 101 }, (_, i) => `t${i}`) },
        expect: 'both-reject',
      },
    ],
  },
  {
    coercer: 'toDiscoveryPrefsPatch',
    schema: discoveryPrefsPatchInputSchema,
    cases: [
      {
        name: 'null interests is no opinion',
        input: { interests: null, region: { lat: 59.33, lng: 18.07 } },
        expect: 'same',
      },
      {
        name: 'absent interests is no opinion',
        input: { region: { lat: 59.33, lng: 18.07 } },
        expect: 'same',
      },
      {
        name: 'an explicit empty list still clears',
        input: { interests: [] },
        expect: 'same',
      },
      { name: 'a list', input: { interests: ['drone'] }, expect: 'same' },
      {
        name: 'a null region with null interests',
        input: { interests: null, region: null },
        expect: 'same',
      },
      {
        name: 'an unreadable region with null interests',
        input: { interests: null, region: 7 },
        expect: 'same',
      },
      {
        name: 'non-string interests',
        input: { interests: [{}] },
        expect: 'both-reject',
      },
      {
        name: 'non-array interests',
        input: { interests: 'drone' },
        expect: 'both-reject',
      },
    ],
  },
  {
    coercer: 'toFollowPackInput',
    schema: followPackInputInputSchema,
    cases: [
      { name: 'one did', input: { dids: [DID] }, expect: 'same' },
      { name: 'two dids', input: { dids: [DID, DID2] }, expect: 'same' },
      { name: 'deduped', input: { dids: [DID, DID, DID2] }, expect: 'same' },
      {
        name: 'junk filtered out',
        input: { dids: [DID, 'nope', null, 5] },
        expect: 'same',
      },
      {
        name: 'at the cap',
        input: { dids: [DID, DID2, 'did:plc:c', 'did:plc:d', 'did:plc:e'] },
        expect: 'same',
      },
      { name: 'missing dids', input: {}, expect: 'both-reject' },
      { name: 'non-array dids', input: { dids: DID }, expect: 'both-reject' },
      { name: 'an empty list', input: { dids: [] }, expect: 'both-reject' },
      { name: 'all junk', input: { dids: ['nope', 7] }, expect: 'both-reject' },
      {
        name: 'past the cap',
        input: {
          dids: [
            'did:plc:a',
            'did:plc:b',
            'did:plc:c',
            'did:plc:d',
            'did:plc:e',
            'did:plc:f',
          ],
        },
        expect: 'both-reject',
      },
    ],
  },
  {
    coercer: 'toLoginInput',
    schema: loginInputInputSchema,
    cases: [
      {
        name: 'a handle',
        input: { handle: 'alice.bsky.social' },
        expect: 'same',
      },
      // Not trimmed: resolution owns what a handle may look like.
      {
        name: 'an untrimmed handle',
        input: { handle: '  alice.bsky.social  ' },
        expect: 'same',
      },
      { name: 'a did', input: { handle: DID }, expect: 'same' },
      { name: 'an empty handle', input: { handle: '' }, expect: 'same' },
      {
        name: 'a returnTo',
        input: { handle: 'a.b', returnTo: '/events' },
        expect: 'same',
      },
      // An unusable returnTo degrades rather than failing the sign-in.
      {
        name: 'a protocol-relative returnTo',
        input: { handle: 'a.b', returnTo: '//evil.example' },
        expect: 'same',
      },
      {
        name: 'a backslash returnTo',
        input: { handle: 'a.b', returnTo: '/\\evil.example' },
        expect: 'same',
      },
      {
        name: 'an absolute returnTo',
        input: { handle: 'a.b', returnTo: 'https://evil.example' },
        expect: 'same',
      },
      {
        name: 'a /login returnTo',
        input: { handle: 'a.b', returnTo: '/login' },
        expect: 'same',
      },
      {
        name: 'an /oauth returnTo',
        input: { handle: 'a.b', returnTo: '/oauth/callback' },
        expect: 'same',
      },
      {
        name: 'a non-ASCII returnTo',
        input: { handle: 'a.b', returnTo: '/evénts' },
        expect: 'same',
      },
      {
        name: 'a CRLF returnTo',
        input: { handle: 'a.b', returnTo: '/a\r\nSet-Cookie: x' },
        expect: 'same',
      },
      {
        name: 'an over-long returnTo',
        input: { handle: 'a.b', returnTo: `/${'x'.repeat(512)}` },
        expect: 'same',
      },
      {
        name: 'a non-string returnTo',
        input: { handle: 'a.b', returnTo: 5 },
        expect: 'same',
      },
      { name: 'a missing handle', input: {}, expect: 'both-reject' },
      {
        name: 'a non-string handle',
        input: { handle: 5 },
        expect: 'both-reject',
      },
    ],
  },
]

describe.each(SUITES)('$coercer', ({ coercer, schema, cases }) => {
  const legacy = LEGACY_COERCERS[coercer]

  const run = (input: unknown) => {
    try {
      return { ok: true as const, value: legacy(input) }
    } catch {
      return { ok: false as const, value: undefined }
    }
  }

  it.each(cases)('$expect for $name', ({ input, expect: relation }) => {
    const before = run(input)
    const after = schema.safeParse(input)
    if (relation === 'both-reject') {
      expect({ legacy: before.ok, schema: after.success }).toEqual({
        legacy: false,
        schema: false,
      })
      return
    }
    // Spelled out rather than asserted separately, so a legacy throw on a
    // 'same' row reports the input instead of an undefined comparison.
    expect({
      legacyAccepted: before.ok,
      schemaAccepted: after.success,
    }).toEqual({ legacyAccepted: true, schemaAccepted: true })
    expect(after.data).toEqual(before.value)
  })

  it.each(NON_OBJECTS)(
    'rejects $name where the coercer did not have to',
    ({ input }) => {
      expect(schema.safeParse(input).success).toBe(false)
    },
  )
})

// Two inputs are not objects by design and so sit outside NON_OBJECTS above:
// the earlier-feed cursor (the client asks for the second page with no
// arguments) and the suggestions region (a device value that must never fail
// the rail).
describe('nullish-tolerant inputs', () => {
  const cases: Array<{ name: string; input: unknown }> = [
    { name: 'undefined', input: undefined },
    { name: 'null', input: null },
    { name: 'a cursor', input: { cursor: 'abc' } },
    { name: 'a blank cursor', input: { cursor: '   ' } },
    { name: 'a sentinel cursor', input: { cursor: 'all' } },
    { name: 'a numeric cursor', input: { cursor: 5 } },
    { name: 'an empty object', input: {} },
  ]

  it.each(cases)('toEarlierInput matches for $name', ({ input }) => {
    expect(earlierInputInputSchema.parse(input)).toEqual(
      LEGACY_COERCERS.toEarlierInput(input),
    )
  })

  const regions: Array<{ name: string; input: unknown }> = [
    { name: 'undefined', input: undefined },
    { name: 'null', input: null },
    { name: 'a string', input: 'Stockholm' },
    { name: 'a number', input: 7 },
    { name: 'an empty object', input: {} },
    { name: 'a region', input: { region: { lat: 59.33, lng: 18.07 } } },
    {
      name: 'a region with a city',
      input: { region: { lat: 59.33, lng: 18.07, city: 'Stockholm' } },
    },
    { name: 'an unreadable region', input: { region: { lat: 'x' } } },
    { name: 'a 0,0 region', input: { region: { lat: 0, lng: 0 } } },
    {
      name: 'an over-precise region',
      input: { region: { lat: 59.3293123, lng: 18.0686987 } },
    },
  ]

  it.each(regions)(
    'toFollowSuggestionsInput matches for $name',
    ({ input }) => {
      expect(followSuggestionsInputInputSchema.parse(input)).toEqual(
        LEGACY_COERCERS.toFollowSuggestionsInput(input),
      )
    },
  )

  it('toEarlierInput rejects a non-object the way its siblings do', () => {
    expect(earlierInputInputSchema.safeParse('abc').success).toBe(false)
  })
})

it('covers every coercer the app had', () => {
  const covered = new Set<string>([
    ...SUITES.map((s) => s.coercer),
    'toEarlierInput',
    'toFollowSuggestionsInput',
  ])
  expect(
    [...Object.keys(LEGACY_COERCERS)].filter((n) => !covered.has(n)),
  ).toEqual([])
})
