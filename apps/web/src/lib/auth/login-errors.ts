import type { LoginErrorCode } from '@onandon/events-contracts'
import type { PlainMessageKey } from '#/lib/i18n/messages'

/**
 * Kept out of the server fn module so the route can import them without the
 * OAuth client. Only `resolve-failed` may tell the viewer to check their spelling.
 */
export type {
  LoginErrorCode,
  StartLoginResult,
} from '@onandon/events-contracts'

/** Catalog keys per code; the code itself is the wire format. */
export const LOGIN_ERROR_KEYS: Record<LoginErrorCode, PlainMessageKey> = {
  'invalid-handle': 'login.error.invalidHandle',
  'resolve-failed': 'login.error.unresolvedHandle',
  unavailable: 'login.error.unavailable',
  'start-failed': 'login.error.hostFailed',
  oauth: 'login.error.cancelled',
}

export function isLoginErrorCode(value: string): value is LoginErrorCode {
  // hasOwn, not `in`: `?error=__proto__` would otherwise pass.
  return Object.hasOwn(LOGIN_ERROR_KEYS, value)
}
