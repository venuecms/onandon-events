import { describe, expect, it } from 'vitest'
import { storedLocationCookieOf } from './stored-location'

// The whole of what the server branch decides, now that it reads the request's
// own header rather than a framework's cookie helper (VEN-1109). Raw, because
// this is also the snapshot the store hook compares by value.
describe('storedLocationCookieOf', () => {
  function request(cookie?: string) {
    return new Request('https://events.onandon.cc/', {
      headers: cookie === undefined ? {} : { cookie },
    })
  }

  it('reads the stored selection a request carries', () => {
    expect(
      storedLocationCookieOf(
        request('atoll_location=%7B%22kind%22%3A%22anywhere%22%7D'),
      ),
    ).toBe('{"kind":"anywhere"}')
  })

  it('answers null when the viewer never chose', () => {
    expect(storedLocationCookieOf(request())).toBeNull()
    expect(storedLocationCookieOf(request('atoll_sid=abc'))).toBeNull()
  })
})
