export const SESSION_COOKIE_NAME = 'atoll_sid'

export interface SessionCookieOptions {
  secure: boolean
  maxAgeSeconds: number
}

export function sessionCookie(
  sid: string,
  options: SessionCookieOptions,
): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${sid}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${options.maxAgeSeconds}`,
  ]
  if (options.secure) parts.push('Secure')
  return parts.join('; ')
}

export function clearSessionCookie(
  options: Pick<SessionCookieOptions, 'secure'>,
): string {
  return sessionCookie('', { ...options, maxAgeSeconds: 0 })
}
