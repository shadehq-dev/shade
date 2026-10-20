import { normalizeUuid, notFound, ownedBy, parseInput, recordAudit, toIso, unauthorized, type DbOrTx, type PluginVisitor, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { and, asc, eq } from 'drizzle-orm'
import * as z from 'zod'
import { visitorProbeNotes } from './notes.sql'

/*
 * A signed-in visitor's own notes (decision 0053): every query is narrowed with `ownedBy`, so a visitor only ever
 * reads, adds and deletes their own. A visitor is not an actor: the routes decide by `request.visitor`, and the
 * audit entries name the plugin acting as itself (`plugin:visitor-probe`, decision 0055). It needs no `uses`: it only
 * touches its own table.
 */

export const NoteInput = z.object({ text: z.string().trim().min(1).max(200) }).strict()

export interface Note {
  id: string
  text: string
  createdAt: string
}

const noteOf = (row: typeof visitorProbeNotes.$inferSelect): Note => ({ id: row.id, text: row.text, createdAt: toIso(row.createdAt) })

export async function listNotes(ctx: ServiceContext, visitor: PluginVisitor | undefined): Promise<Note[]> {
  const rows = await ctx.db.select().from(visitorProbeNotes).where(ownedBy(visitorProbeNotes.visitorId, visitor)).orderBy(asc(visitorProbeNotes.createdAt))
  return rows.map(noteOf)
}

export async function addNote(ctx: ServiceContext, visitor: PluginVisitor | undefined, input: unknown): Promise<Note> {
  if (!visitor) throw unauthorized('Sign in first')
  const { text } = parseInput(NoteInput, input)
  return ctx.db.transaction(async (tx) => {
    const [row] = await tx.insert(visitorProbeNotes).values({ visitorId: visitor.id, text }).returning()
    await recordAudit(tx, ctx, { action: 'visitor-probe.note-add', targetType: 'visitor-probe-note', targetId: row!.id, summary: 'A visitor added a note' })
    return noteOf(row!)
  })
}

export async function deleteNote(ctx: ServiceContext, visitor: PluginVisitor | undefined, id: string): Promise<void> {
  const owner = ownedBy(visitorProbeNotes.visitorId, visitor)
  const key = normalizeUuid(id)
  if (!key) throw notFound('Note not found')
  await ctx.db.transaction(async (tx) => {
    // Another visitor's note is not found, as an unknown one.
    const [row] = await tx.delete(visitorProbeNotes).where(and(owner, eq(visitorProbeNotes.id, key))).returning({ id: visitorProbeNotes.id })
    if (!row) throw notFound('Note not found')
    await recordAudit(tx, ctx, { action: 'visitor-probe.note-delete', targetType: 'visitor-probe-note', targetId: row.id, summary: 'A visitor deleted a note' })
  })
}

/** The notes of the account with this address, for the privacy screen and the visitor's own download. */
export async function findNotes(db: DbOrTx, email: string): Promise<Note[]> {
  return (await db.select().from(visitorProbeNotes).where(ownedBy(visitorProbeNotes.visitorId, { email }))).map(noteOf)
}

export async function eraseNotes(db: DbOrTx, email: string): Promise<number> {
  return (await db.delete(visitorProbeNotes).where(ownedBy(visitorProbeNotes.visitorId, { email })).returning({ id: visitorProbeNotes.id })).length
}
