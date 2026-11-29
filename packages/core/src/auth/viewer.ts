import { SignInRequiredError } from '../errors.ts'
import type { AtprotoSession } from '../atproto/session.ts'

/**
 * A thunk, so readers start it beside their store reads and skip it when
 * unneeded. It may reject: an adapter must not swallow that, or "couldn't load"
 * becomes "not signed in".
 */
export type ReadViewerSession = () => Promise<AtprotoSession | null>

/** The error's message is the one the viewer reads ("Sign in to save events"). */
export async function requireSession(
  getSession: ReadViewerSession,
  message: string,
): Promise<AtprotoSession> {
  const session = await getSession()
  if (!session) throw new SignInRequiredError(message)
  return session
}
