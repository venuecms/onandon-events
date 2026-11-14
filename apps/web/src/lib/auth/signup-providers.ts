import type { PlainMessageKey } from '#/lib/i18n/messages'

// Hosts a viewer without an AT Protocol account can sign up with, offered on
// the sign-in screen (VEN-1068). Any PDS account works here — OAuth login by
// handle resolves the account's own host — so these are entry points, not a
// gate. URLs verified 2026-11-08: blacksky.community serves Blacksky's
// signup, eurosky.social redirects to the Eurosky portal (linked straight to
// its create-account page), and bsky.app hosts Bluesky's own flow.
export interface SignupProvider {
  // Analytics label; the handle itself is never tracked.
  slug: string
  // The host's own name, which is a brand and so is not translated.
  label: string
  // The key for the one-line description, not the words (VEN-1096). This is a
  // module-level constant evaluated at import time, before any viewer exists,
  // so it cannot hold a translated string — the sign-in screen translates it
  // at render. `PlainMessageKey` because these interpolate nothing.
  blurbKey: PlainMessageKey
  url: string
}

export const SIGNUP_PROVIDERS: readonly SignupProvider[] = [
  {
    slug: 'blacksky',
    label: 'Blacksky',
    blurbKey: 'signup.blacksky',
    url: 'https://blacksky.community/',
  },
  {
    slug: 'eurosky',
    label: 'Eurosky',
    blurbKey: 'signup.eurosky',
    url: 'https://portal.eurosky.tech/create-account',
  },
  {
    slug: 'bluesky',
    label: 'Bluesky',
    blurbKey: 'signup.bluesky',
    url: 'https://bsky.app/',
  },
]
