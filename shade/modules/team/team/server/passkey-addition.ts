import { and, eq } from 'drizzle-orm'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { teamLinks } from './team.sql.ts'

/**
 * A session's leave to add a passkey (review F2): a `passkey` row in `team_links` keyed by the session's id, holding
 * the member's id, for five minutes. Given by `allowPasskeyAddition` (team.ts) after the password, checked before Better
 * Auth starts a registration, and forgotten once a passkey was added with it (auth.ts).
 */
export const PASSKEY_ADDITION_MS = 5 * 60_000

/** Forgets a session's leave to add a passkey. */
export async function endPasskeyAddition(db: DbOrTx, sessionId: string): Promise<void> {
  await db.delete(teamLinks).where(and(eq(teamLinks.kind, 'passkey'), eq(teamLinks.key, sessionId)))
}
