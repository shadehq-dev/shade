import { jsonb, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core'
import { createdAt, id, updatedAt } from '../../../../kernel/db/columns.ts'
import type { TimeRules } from '../shared/time-rules.ts'

/*
 * Time rules (decision 0002 point 21.4): a module's named rules for when something is open (appointments' hours, one
 * per location), in the site's time zone. The module names them, as it names its holds' resources.
 */
export const timeRules = pgTable('time_rules', {
  id: id(),
  /** The module they belong to. */
  owner: text('owner').notNull(),
  /** The module's name for them: `default`, `location:<id>`. */
  key: text('key').notNull(),
  rules: jsonb('rules').$type<TimeRules>().notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, t => [
  uniqueIndex('time_rules_owner_key_idx').on(t.owner, t.key)
])
