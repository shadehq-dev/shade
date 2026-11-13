import { and, eq, ne } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { generateToken, hashToken } from './crypto.ts'
import { apiTokens } from './team.sql.ts'

/*
 * The tokens of the client's services (decision 0002 point 14): made when an admin approves a service and deleted when it is
 * revoked, by `features/services`, which checks `services.manage` first. `resolveApiToken` (team.ts) reads them.
 */

/**
 * Makes the token of a service an admin approves, in the approval's transaction: owned by the approving admin, named
 * after the service, with exactly its actions and no expiry. Returns the raw token, shown once.
 */
export async function issueServiceToken(tx: DbOrTx, input: { ownerId: string, service: string, actions: readonly string[] }): Promise<{ id: string, raw: string, prefix: string }> {
  const raw = generateToken('shd')
  const [created] = await tx.insert(apiTokens)
    .values({ userId: input.ownerId, name: input.service, kind: 'service', actions: [...input.actions], tokenHash: hashToken(raw), prefix: raw.slice(0, 10) })
    .returning({ id: apiTokens.id, prefix: apiTokens.prefix })
  return { id: created!.id, raw, prefix: created!.prefix }
}

/**
 * Deletes every token of a service but `keep` (review F3): the service's name owns them, not only the one on its row,
 * so a start that died after the host took its token leaves none that revoking misses.
 */
export async function deleteServiceTokensOf(tx: DbOrTx, service: string, keep?: string): Promise<void> {
  await tx.delete(apiTokens).where(and(eq(apiTokens.kind, 'service'), eq(apiTokens.name, service), keep ? ne(apiTokens.id, keep) : undefined))
}

/** Deletes a service's token when its service is revoked. */
export async function deleteServiceToken(tx: DbOrTx, tokenId: string): Promise<void> {
  await tx.delete(apiTokens).where(and(eq(apiTokens.id, tokenId), eq(apiTokens.kind, 'service')))
}
