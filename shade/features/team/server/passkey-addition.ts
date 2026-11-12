import { eq } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { authVerifications } from './team.sql.ts'

/**
 * A session's leave to add a passkey (review F2): a row in `auth_verifications` named after the session, holding the
 * member's id, for five minutes. Given by `allowPasskeyAddition` (team.ts) after the password, checked before Better
 * Auth starts a registration, and forgotten once a passkey was added with it (auth.ts).
 */
export const PASSKEY_ADDITION_MS = 5 * 60_000

/** The leave's identifier for a session. */
export const passkeyAdditionOf = (sessionId: string) => `shade-passkey:${sessionId}`

/** Forgets a session's leave to add a passkey. */
export async function endPasskeyAddition(db: DbOrTx, sessionId: string): Promise<void> {
  await db.delete(authVerifications).where(eq(authVerifications.identifier, passkeyAdditionOf(sessionId)))
}
