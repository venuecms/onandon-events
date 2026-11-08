// Hosts a viewer without an AT Protocol account can sign up with, offered on
// the sign-in screen (VEN-1068). Any PDS account works here — OAuth login by
// handle resolves the account's own host — so these are entry points, not a
// gate. URLs verified 2026-11-08: blacksky.community serves Blacksky's
// signup, eurosky.social redirects to the Eurosky portal (linked straight to
// its create-account page), and bsky.app hosts Bluesky's own flow.
export interface SignupProvider {
  // Analytics label; the handle itself is never tracked.
  slug: string
  label: string
  blurb: string
  url: string
}

export const SIGNUP_PROVIDERS: readonly SignupProvider[] = [
  {
    slug: 'blacksky',
    label: 'Blacksky',
    blurb: 'Community-run hosting by the Blacksky collective.',
    url: 'https://blacksky.community/',
  },
  {
    slug: 'eurosky',
    label: 'Eurosky',
    blurb: 'Accounts hosted in Europe by Eurosky.',
    url: 'https://portal.eurosky.tech/create-account',
  },
  {
    slug: 'bluesky',
    label: 'Bluesky',
    blurb: 'The Bluesky app’s own account host.',
    url: 'https://bsky.app/',
  },
]
