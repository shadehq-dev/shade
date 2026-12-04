import { normalizeUuid, notFound, ownedBy, parseInput, recordAudit, toIso, unauthorized, type DbOrTx, type ModuleAccount, type ServiceContext } from '@shadestack/module-sdk/server'
import { and, asc, eq } from 'drizzle-orm'
import * as z from 'zod'
import { accountProbeNotes } from './notes.sql.ts'

/*
 * An account's own notes (decision 0009): every query is narrowed with `ownedBy`, so an account only ever
 * reads, adds and deletes their own. An account is not an actor: the routes decide by `request.account`, and the
 * audit entries name the module acting as itself (`package:account-probe`, decision 0011). It needs no `uses`: it only
 * touches its own table.
 */

export const NoteInput = z.object({ text: z.string().trim().min(1).max(200) }).strict()

export interface Note {
  id: string
  text: string
  createdAt: string
}

const noteOf = (row: typeof accountProbeNotes.$inferSelect): Note => ({ id: row.id, text: row.text, createdAt: toIso(row.createdAt) })

export async function listNotes(ctx: ServiceContext, account: ModuleAccount | undefined): Promise<Note[]> {
  const rows = await ctx.db.select().from(accountProbeNotes).where(ownedBy(accountProbeNotes.accountId, account)).orderBy(asc(accountProbeNotes.createdAt))
  return rows.map(noteOf)
}

export async function addNote(ctx: ServiceContext, account: ModuleAccount | undefined, input: unknown): Promise<Note> {
  if (!account) throw unauthorized('Sign in first')
  const { text } = parseInput(NoteInput, input)
  return ctx.db.transaction(async (tx) => {
    const [row] = await tx.insert(accountProbeNotes).values({ accountId: account.id, text }).returning()
    await recordAudit(tx, ctx, { action: 'account-probe.note-add', targetType: 'account-probe-note', targetId: row!.id, summary: 'An account added a note' })
    return noteOf(row!)
  })
}

export async function deleteNote(ctx: ServiceContext, account: ModuleAccount | undefined, id: string): Promise<void> {
  const owner = ownedBy(accountProbeNotes.accountId, account)
  const key = normalizeUuid(id)
  if (!key) throw notFound('Note not found')
  await ctx.db.transaction(async (tx) => {
    // Another account's note is not found, as an unknown one.
    const [row] = await tx.delete(accountProbeNotes).where(and(owner, eq(accountProbeNotes.id, key))).returning({ id: accountProbeNotes.id })
    if (!row) throw notFound('Note not found')
    await recordAudit(tx, ctx, { action: 'account-probe.note-delete', targetType: 'account-probe-note', targetId: row.id, summary: 'An account deleted a note' })
  })
}

/** The notes of the account with this address, for the privacy screen and the account's own download. */
export async function findNotes(db: DbOrTx, email: string): Promise<Note[]> {
  return (await db.select().from(accountProbeNotes).where(ownedBy(accountProbeNotes.accountId, { email }))).map(noteOf)
}

export async function eraseNotes(db: DbOrTx, email: string): Promise<number> {
  return (await db.delete(accountProbeNotes).where(ownedBy(accountProbeNotes.accountId, { email })).returning({ id: accountProbeNotes.id })).length
}
