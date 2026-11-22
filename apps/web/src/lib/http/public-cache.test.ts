import { describe, expect, it } from 'vitest'
import { isDirectServerFnRequest } from './public-cache'

// The rule that does not survive the move to Hono, and the one most likely to
// go wrong silently: a server fn called during SSR runs against the document
// request, so a cache header set there would pin the signed-in HTML — the
// viewer's header, their saved state, the dehydrated payload — at the edge.
describe('isDirectServerFnRequest', () => {
  it('accepts a direct RPC invocation', () => {
    expect(
      isDirectServerFnRequest(
        new URL('https://events.onandon.cc/_serverFn/fetchEvents?x=1'),
      ),
    ).toBe(true)
  })

  it('refuses a document request, which is what SSR runs against', () => {
    expect(isDirectServerFnRequest(new URL('https://events.onandon.cc/'))).toBe(
      false,
    )
    expect(
      isDirectServerFnRequest(new URL('https://events.onandon.cc/events/a/b')),
    ).toBe(false)
  })

  it('refuses a path that merely mentions the prefix further along', () => {
    expect(
      isDirectServerFnRequest(
        new URL('https://events.onandon.cc/x/_serverFn/y'),
      ),
    ).toBe(false)
  })
})
