import { createHash, timingSafeEqual } from 'node:crypto'

// Hashing first equalizes length, so timingSafeEqual never throws.
export function tokenEquals(presented: string, expected: string): boolean {
  const a = createHash('sha256').update(presented).digest()
  const b = createHash('sha256').update(expected).digest()
  return timingSafeEqual(a, b)
}

export function bearerAuthorized(request: Request, token: string): boolean {
  const header = request.headers.get('authorization')
  if (!header) return false
  const presented = /^Bearer\s+(.+)$/i.exec(header)?.[1]
  return presented !== undefined && tokenEquals(presented, token)
}
