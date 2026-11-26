import { forbidden, ownedByOrganisation, parseInput, toIso, type DbOrTx, type PluginAccount, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { and, asc, eq } from 'drizzle-orm'
import * as z from 'zod'
import { organisationProbeDocuments } from './documents.sql.ts'

/*
 * A client portal's documents (decision 0009): core lets only an account whose role gives `documents.read` reach the
 * list, and `ownedByOrganisation` narrows it to the organisations they belong to where their role gives it. Adding one
 * names the organisation, which must be one where they may write.
 */

export interface Document {
  id: string
  organisationId: string
  title: string
  createdAt: string
}

const toDocument = (row: typeof organisationProbeDocuments.$inferSelect): Document => ({ id: row.id, organisationId: row.organisationId, title: row.title, createdAt: toIso(row.createdAt) })

export async function listDocuments(ctx: ServiceContext, account: PluginAccount | undefined): Promise<Document[]> {
  const rows = await ctx.db.select().from(organisationProbeDocuments)
    .where(ownedByOrganisation(organisationProbeDocuments.organisationId, account, 'documents.read'))
    .orderBy(asc(organisationProbeDocuments.title))
  return rows.map(toDocument)
}

export const DocumentInput = z.strictObject({ organisation: z.uuid(), title: z.string().trim().min(1).max(200) })

/** Adds a document to an organisation where the account may write; FORBIDDEN in any other. */
export async function addDocument(ctx: ServiceContext, account: PluginAccount | undefined, raw: unknown): Promise<Document> {
  const input = parseInput(DocumentInput, raw)
  return ctx.db.transaction(async (tx) => {
    const [row] = await tx.insert(organisationProbeDocuments).values({ organisationId: input.organisation, title: input.title }).returning()
    const [allowed] = await tx.select({ id: organisationProbeDocuments.id }).from(organisationProbeDocuments)
      .where(and(eq(organisationProbeDocuments.id, row!.id), ownedByOrganisation(organisationProbeDocuments.organisationId, account, 'documents.write')))
    if (!allowed) throw forbidden('You may not add documents to this organisation')
    return toDocument(row!)
  })
}

/** A person's export: the documents of the organisations they belong to. Their erasure leaves them: they are the organisation's. */
export async function findDocuments(db: DbOrTx, email: string): Promise<Document[]> {
  return (await db.select().from(organisationProbeDocuments).where(ownedByOrganisation(organisationProbeDocuments.organisationId, { email }))).map(toDocument)
}
