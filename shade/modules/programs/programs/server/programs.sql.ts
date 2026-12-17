import { jsonb, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { createdAt, enumValues, updatedAt } from '../../../../kernel/db/columns.ts'
import { apiTokens, teamMembers } from '../../../../modules/team/team/server/index.ts'
import { ProgramStatus, type ProgramDeclaration } from '../shared/programs.ts'

export const programStatusEnum = pgEnum('program_status', enumValues(ProgramStatus))

/**
 * The client's programs (decision 0006 point 2): one row per program, its declaration as registered, and its approval. An
 * approved program has a token of its own (`api_tokens`, kind `program`); revoking deletes it, and the row stays.
 */
export const programs = pgTable('programs', {
  name: text('name').primaryKey(),
  description: text('description').notNull(),
  /** The declaration (`program.json`), checked and normalised. */
  declaration: jsonb('declaration').$type<ProgramDeclaration>().notNull(),
  /** The image's digest (`sha256:…`), from the declaration's pinned image: what an approval is for. */
  imageDigest: text('image_digest').notNull(),
  status: programStatusEnum('status').notNull().default('pending'),
  approvedBy: uuid('approved_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  /** Its token while approved; null otherwise. */
  tokenId: uuid('token_id').references(() => apiTokens.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})
