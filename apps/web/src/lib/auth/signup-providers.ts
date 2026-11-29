import type { PlainMessageKey } from '#/lib/i18n/messages'

// Entry points, not a gate: OAuth login works with any PDS account.
export interface SignupProvider {
  slug: string
  label: string
  // A key, not words: this is evaluated at import, before any viewer locale exists.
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
