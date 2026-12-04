import { createdAt, id, organisationReference } from '@shadestack/module-sdk/server'
import { index, pgTable, text } from 'drizzle-orm/pg-core'

/** An organisation's documents (decision 0009 point 26): they belong to the organisation and go with it. */
export const organisationProbeDocuments = pgTable('organisation_probe_documents', {
  id: id(),
  organisationId: organisationReference('organisation_id').notNull(),
  title: text('title').notNull(),
  createdAt: createdAt()
}, t => [
  index('organisation_probe_documents_organisation_id_idx').on(t.organisationId)
])
