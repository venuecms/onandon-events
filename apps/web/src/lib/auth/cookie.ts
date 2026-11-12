export const SESSION_COOKIE_NAME = 'atoll_sid'

export interface SessionCookieOptions {
  /** Emit the `Secure` attribute (anything served over https). */
  secure: boolean
  maxAgeSeconds: number
}

/** `Set-Cookie` value establishing the app session. */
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

/** `Set-Cookie` value clearing the app session (same attributes, expired). */
export function clearSessionCookie(
  options: Pick<SessionCookieOptions, 'secure'>,
): string {
  return sessionCookie('', { ...options, maxAgeSeconds: 0 })
}
