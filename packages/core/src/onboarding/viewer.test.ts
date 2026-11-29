import { beforeEach, describe, expect, it, vi } from 'vitest'
import { listFollowedDids } from '../curation/curation.ts'
import { readViewerDiscoveryPrefs } from './prefs.ts'
import { readOnboardingViewer } from './viewer.ts'
import type { AtprotoSession } from '../atproto/session.ts'

vi.mock('../curation/curation.ts', () => ({ listFollowedDids: vi.fn() }))
vi.mock('./prefs.ts', () => ({ readViewerDiscoveryPrefs: vi.fn() }))

const REQUEST = {
  url: 'http://api.test/v1/onboarding/viewer',
  headers: new Headers(),
}
const SESSION = { did: 'did:plc:alice' } as unknown as AtprotoSession
const PREFS = { region: null, interests: ['music'] }

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(listFollowedDids).mockResolvedValue(['did:plc:venue'])
  vi.mocked(readViewerDiscoveryPrefs).mockResolvedValue(PREFS)
})

describe('readOnboardingViewer', () => {
  it("answers the signed-in viewer's follows and saved picks", async () => {
    await expect(
      readOnboardingViewer(async () => SESSION, REQUEST),
    ).resolves.toEqual({
      signedIn: true,
      followedDids: ['did:plc:venue'],
      prefs: PREFS,
    })
  })

  it('reads no follow list for a signed-out viewer', async () => {
    await expect(
      readOnboardingViewer(async () => null, REQUEST),
    ).resolves.toEqual({ signedIn: false, followedDids: [], prefs: PREFS })
    expect(listFollowedDids).not.toHaveBeenCalled()
  })

  // Each of the three is decoration on a page that works without it, so a
  // failure degrades that panel rather than the read.
  it('reads a session the store could not restore as signed out', async () => {
    await expect(
      readOnboardingViewer(() => Promise.reject(new Error('redis')), REQUEST),
    ).resolves.toEqual({ signedIn: false, followedDids: [], prefs: PREFS })
  })

  it('reads a follow walk the PDS refused as no follows', async () => {
    vi.mocked(listFollowedDids).mockRejectedValue(new Error('pds'))

    await expect(
      readOnboardingViewer(async () => SESSION, REQUEST),
    ).resolves.toMatchObject({ signedIn: true, followedDids: [] })
  })

  it('starts the prefs read without waiting for the session restore', async () => {
    let released = (): void => {}
    const session = new Promise<AtprotoSession | null>((resolve) => {
      released = () => resolve(SESSION)
    })

    const payload = readOnboardingViewer(() => session, REQUEST)
    await Promise.resolve()

    expect(readViewerDiscoveryPrefs).toHaveBeenCalledWith(REQUEST)
    released()
    await payload
  })
})
