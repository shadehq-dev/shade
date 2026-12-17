import { and, eq, ne } from 'drizzle-orm'
import { generateToken, hashToken } from './crypto.ts'
import { apiTokens } from './team.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * The tokens of the client's programs (decision 0006 point 2): made when an admin approves a program and deleted when it is
 * revoked, by `modules/programs/programs`, which checks `programs.manage` first. `resolveApiToken` (team.ts) reads them.
 */

/**
 * Makes the token of a program an admin approves, in the approval's transaction: owned by the approving admin, named
 * after the program, with exactly its actions and no expiry. Returns the raw token, shown once.
 */
export async function issueProgramToken(ctx: DataContext, input: { ownerId: string, program: string, actions: readonly string[] }): Promise<{ id: string, raw: string, prefix: string }> {
  const raw = generateToken('shd')
  const [created] = await db(ctx).insert(apiTokens)
    .values({ teamMemberId: input.ownerId, name: input.program, kind: 'program', actions: [...input.actions], tokenHash: hashToken(raw), prefix: raw.slice(0, 10) })
    .returning({ id: apiTokens.id, prefix: apiTokens.prefix })
  return { id: created!.id, raw, prefix: created!.prefix }
}

/**
 * Deletes every token of a program but `keep` (review F3): the program's name owns them, not only the one on its row,
 * so a start that died after the host took its token leaves none that revoking misses.
 */
export async function deleteProgramTokensOf(ctx: DataContext, program: string, keep?: string): Promise<void> {
  await db(ctx).delete(apiTokens).where(and(eq(apiTokens.kind, 'program'), eq(apiTokens.name, program), keep ? ne(apiTokens.id, keep) : undefined))
}

/** Deletes a program's token when its program is revoked. */
export async function deleteProgramToken(ctx: DataContext, tokenId: string): Promise<void> {
  await db(ctx).delete(apiTokens).where(and(eq(apiTokens.id, tokenId), eq(apiTokens.kind, 'program')))
}
