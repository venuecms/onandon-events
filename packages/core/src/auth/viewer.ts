import { SignInRequiredError } from '../errors.ts'
import type { AtprotoSession } from '../atproto/session.ts'

/**
 * How a caller hands the viewer's session to a read that overlaps it with
 * public work.
 *
 * A thunk rather than a value, because restoring a session costs a KV read
 * and, worst case, a token refresh under the distributed lock: every reader
 * here starts it beside its store reads rather than awaiting it first, and a
 * reader that never needs it must not pay for it at all.
 *
 * It may reject, and the distinction is load-bearing: a reader that treats an
 * unreadable session store as "signed out" says so with its own `.catch`,
 * while the ones that answer `degraded` instead need the rejection to reach
 * them. An adapter that swallows it on their behalf turns "we couldn't load
 * your saved events" into "you aren't signed in".
 */
export type ReadViewerSession = () => Promise<AtprotoSession | null>

/**
 * The session a repo write needs, or the refusal naming what signing in would
 * let the viewer do.
 *
 * The message travels with the error because it is the one the viewer reads —
 * apps/web surfaces it on the control that was clicked, and the API answers it
 * as a 401's detail. Both say "Sign in to save events" rather than
 * "Unauthorized".
 */
export async function requireSession(
  getSession: ReadViewerSession,
  message: string,
): Promise<AtprotoSession> {
  const session = await getSession()
  if (!session) throw new SignInRequiredError(message)
  return session
}
