import { sql } from 'drizzle-orm'
import { jsonb, pgTable, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { id, updatedAt } from '../../../../kernel/db/columns.ts'
import { teamMembers } from '../../../team/team/server/index.ts'
import type { DashboardCard } from '../shared/dashboard.ts'

/**
 * Dashboard layouts (decision 0012 point 22): one per team member (`owner_id`), and at most one without an owner, the
 * instance default.
 */
export const dashboardLayouts = pgTable('dashboard_layouts', {
  id: id(),
  ownerId: uuid('owner_id').references(() => teamMembers.id, { onDelete: 'cascade' }),
  cards: jsonb('cards').$type<DashboardCard[]>().notNull(),
  updatedAt: updatedAt()
}, t => [
  uniqueIndex('dashboard_layouts_owner_idx').on(t.ownerId).where(sql`${t.ownerId} is not null`),
  // Every row without an owner has the same key, so a second default is refused.
  uniqueIndex('dashboard_layouts_default_idx').on(sql`(1)`).where(sql`${t.ownerId} is null`)
])
