import { index, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id } from '../../../../kernel/db/columns.ts'
import { viaEnum } from '../../../../kernel/identity/identity.sql.ts'
import { teamMembers } from '../../../team/team/server/index.ts'

export const auditLog = pgTable('audit_log', {
  id: id(),
  actorId: uuid('actor_id').references(() => teamMembers.id, { onDelete: 'set null' }),
  actorName: text('actor_name'),
  /** The module that acted as itself (decision 0011), else null. Set only by `recordAudit`, never from a name. */
  actorModule: text('actor_module'),
  action: text('action').notNull(),
  targetType: text('target_type').notNull(),
  targetId: text('target_id'),
  summary: text('summary').notNull(),
  meta: jsonb('meta').$type<Record<string, unknown>>(),
  via: viaEnum('via').notNull(),
  createdAt: createdAt()
}, t => [
  index('audit_log_created_at_idx').on(t.createdAt),
  index('audit_log_actor_id_idx').on(t.actorId),
  index('audit_log_action_idx').on(t.action),
  index('audit_log_target_idx').on(t.targetType, t.targetId)
])
