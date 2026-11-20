import { describe, expect, it } from 'vitest'
import { recordSubjects } from './feed.ts'

// The rest of this module is covered by apps/web's curation/feed.test.ts,
// which reads it through the shim at its old path.

describe('recordSubjects', () => {
  it('reads the subject off each record, in order', () => {
    expect(
      recordSubjects([
        { value: { subject: 'at://did:plc:v/c/r1' } },
        { value: { subject: 'did:plc:venue' } },
      ]),
    ).toEqual(['at://did:plc:v/c/r1', 'did:plc:venue'])
  })

  it('has nothing to say about an empty walk', () => {
    expect(recordSubjects([])).toEqual([])
  })

  // Records come off someone else's PDS: a subject that is not a string must
  // not reach a store read as `undefined`.
  it('drops a record whose subject is not a string', () => {
    expect(
      recordSubjects([
        { value: {} },
        { value: { subject: 42 } },
        { value: { subject: null } },
        { value: { subject: { uri: 'at://x' } } },
        { value: { subject: 'at://did:plc:v/c/r1' } },
      ]),
    ).toEqual(['at://did:plc:v/c/r1'])
  })

  it('keeps a duplicate, which is the caller’s to fold', () => {
    expect(
      recordSubjects([
        { value: { subject: 'did:plc:venue' } },
        { value: { subject: 'did:plc:venue' } },
      ]),
    ).toEqual(['did:plc:venue', 'did:plc:venue'])
  })
})
