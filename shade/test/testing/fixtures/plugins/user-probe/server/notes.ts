import { normalizeUuid, notFound, ownedBy, parseInput, recordAudit, toIso, unauthorized, type DbOrTx, type PluginUser, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { and, asc, eq } from 'drizzle-orm'
import * as z from 'zod'
import { userProbeNotes } from './notes.sql.ts'

/*
 * A user's own notes (decision 0011): every query is narrowed with `ownedBy`, so a user only ever
 * reads, adds and deletes their own. A user is not an actor: the routes decide by `request.user`, and the
 * audit entries name the plugin acting as itself (`plugin:user-probe`, decision 0008). It needs no `uses`: it only
 * touches its own table.
 */

export const NoteInput = z.object({ text: z.string().trim().min(1).max(200) }).strict()

export interface Note {
  id: string
  text: string
  createdAt: string
}

const noteOf = (row: typeof userProbeNotes.$inferSelect): Note => ({ id: row.id, text: row.text, createdAt: toIso(row.createdAt) })

export async function listNotes(ctx: ServiceContext, user: PluginUser | undefined): Promise<Note[]> {
  const rows = await ctx.db.select().from(userProbeNotes).where(ownedBy(userProbeNotes.userId, user)).orderBy(asc(userProbeNotes.createdAt))
  return rows.map(noteOf)
}

export async function addNote(ctx: ServiceContext, user: PluginUser | undefined, input: unknown): Promise<Note> {
  if (!user) throw unauthorized('Sign in first')
  const { text } = parseInput(NoteInput, input)
  return ctx.db.transaction(async (tx) => {
    const [row] = await tx.insert(userProbeNotes).values({ userId: user.id, text }).returning()
    await recordAudit(tx, ctx, { action: 'user-probe.note-add', targetType: 'user-probe-note', targetId: row!.id, summary: 'A user added a note' })
    return noteOf(row!)
  })
}

export async function deleteNote(ctx: ServiceContext, user: PluginUser | undefined, id: string): Promise<void> {
  const owner = ownedBy(userProbeNotes.userId, user)
  const key = normalizeUuid(id)
  if (!key) throw notFound('Note not found')
  await ctx.db.transaction(async (tx) => {
    // Another user's note is not found, as an unknown one.
    const [row] = await tx.delete(userProbeNotes).where(and(owner, eq(userProbeNotes.id, key))).returning({ id: userProbeNotes.id })
    if (!row) throw notFound('Note not found')
    await recordAudit(tx, ctx, { action: 'user-probe.note-delete', targetType: 'user-probe-note', targetId: row.id, summary: 'A user deleted a note' })
  })
}

/** The notes of the account with this address, for the privacy screen and the user's own download. */
export async function findNotes(db: DbOrTx, email: string): Promise<Note[]> {
  return (await db.select().from(userProbeNotes).where(ownedBy(userProbeNotes.userId, { email }))).map(noteOf)
}

export async function eraseNotes(db: DbOrTx, email: string): Promise<number> {
  return (await db.delete(userProbeNotes).where(ownedBy(userProbeNotes.userId, { email })).returning({ id: userProbeNotes.id })).length
}
