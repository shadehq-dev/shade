import { boolean, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { createdAt, id } from '../../../platform/db/columns'

/** Frontends besides SHADE's own site (decision 0017): their origin for CORS, their deploy webhook. */
export const frontends = pgTable('frontends', {
  id: id(),
  name: text('name').notNull(),
  origin: text('origin').notNull().unique(),
  deployWebhookUrl: text('deploy_webhook_url'),
  lastDeployAt: timestamp('last_deploy_at', { withTimezone: true }),
  lastDeployOk: boolean('last_deploy_ok'),
  lastDeployError: text('last_deploy_error'),
  createdAt: createdAt()
})
