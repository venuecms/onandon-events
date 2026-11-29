import { createIsomorphicFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'

/** The origin this document was served from; crawlers need absolute urls. */
export const siteOrigin = createIsomorphicFn()
  .server((): string | undefined => {
    try {
      return new URL(getRequest().url).origin
    } catch {
      return undefined
    }
  })
  .client((): string | undefined => window.location.origin)
