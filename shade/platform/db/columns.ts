import { timestamp, uuid } from 'drizzle-orm/pg-core'

/** Shared column builders so every table uses the same conventions. */
export const id = () => uuid('id').primaryKey().defaultRandom()
export const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
export const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date())

/** Zod enum options as the non-empty tuple `pgEnum` expects, so values stay defined in the `shared/` schemas. */
export const enumValues = <T extends string>(schema: { options: readonly T[] }) => schema.options as [T, ...T[]]
