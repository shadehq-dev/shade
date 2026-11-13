import { jsonb, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { createdAt, enumValues, updatedAt } from '../../../kernel/db/columns.ts'
import { apiTokens, teamMembers } from '../../team/server/index.ts'
import { ServiceStatus, type ServiceDeclaration } from '../shared/services.ts'

export const serviceStatusEnum = pgEnum('service_status', enumValues(ServiceStatus))

/**
 * The client's services (decision 0002 point 14): one row per service, its declaration as registered, and its approval. An
 * approved service has a token of its own (`api_tokens`, kind `service`); revoking deletes it, and the row stays.
 */
export const services = pgTable('services', {
  name: text('name').primaryKey(),
  description: text('description').notNull(),
  /** The declaration (`service.json`), checked and normalised. */
  declaration: jsonb('declaration').$type<ServiceDeclaration>().notNull(),
  /** The image's digest (`sha256:…`), from the declaration's pinned image: what an approval is for. */
  imageDigest: text('image_digest').notNull(),
  status: serviceStatusEnum('status').notNull().default('pending'),
  approvedBy: uuid('approved_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  /** Its token while approved; null otherwise. */
  tokenId: uuid('token_id').references(() => apiTokens.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})
