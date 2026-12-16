import { sql } from 'drizzle-orm'
import { check, integer, pgEnum, text, timestamp, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core'
import { teamMembers } from '../../../modules/team/team/server/index.ts'

/*
 * Building blocks used by collections.generated.ts. The generator emits calls to these so every
 * collection gets identical system columns.
 */

export const entryStatusEnum = pgEnum('entry_status', ['draft', 'published'])

/** Primary key of an ordinary collection. */
export const entryId = () => uuid('id').primaryKey().defaultRandom()

/** Primary key of a singleton: always 1 (pair with `singletonCheck`). */
export const singletonId = () => integer('id').primaryKey().default(1)
export const singletonCheck = (table: string, id: AnyPgColumn) => check(`${table}_singleton`, sql`${id} = 1`)

/** Draft/publish state of the working copy. `versionsId` is the versions table's id column. */
export const publishingColumns = (versionsId: () => AnyPgColumn) => ({
  status: entryStatusEnum('status').notNull().default('draft'),
  latestVersionId: uuid('latest_version_id').references(versionsId, { onDelete: 'set null' }),
  publishedVersionId: uuid('published_version_id').references(versionsId, { onDelete: 'set null' }),
  publishedAt: timestamp('published_at', { withTimezone: true })
})

/** A published entry always has its published version (pair with `publishingColumns` on the main table). */
export const publishedVersionCheck = (table: string, status: AnyPgColumn, publishedVersionId: AnyPgColumn) =>
  check(`${table}_published_version`, sql`${status} <> 'published' or ${publishedVersionId} is not null`)

export const auditColumns = () => ({
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  createdBy: uuid('created_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  updatedBy: uuid('updated_by').references(() => teamMembers.id, { onDelete: 'set null' })
})

/** Leading columns of a versions table. `parentId` is the main table's id (uuid or singleton integer). */
export const versionUuidParent = (parentId: () => AnyPgColumn) => uuid('parent_id').notNull().references(parentId, { onDelete: 'cascade' })
export const versionIntegerParent = (parentId: () => AnyPgColumn) => integer('parent_id').notNull().references(parentId, { onDelete: 'cascade' })

export const versionColumns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  versionNote: text('version_note'),
  versionAuthorId: uuid('version_author_id').references(() => teamMembers.id, { onDelete: 'set null' }),
  versionCreatedAt: timestamp('version_created_at', { withTimezone: true }).notNull().defaultNow()
})

/**
 * Leading columns of a repeater child table. Pair with a `parent_id` column whose foreign key is named
 * explicitly (`<table>_parent_fk`): drizzle's default names exceed Postgres's 63-byte limit on nested tables.
 */
export const childColumns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  position: integer('position').notNull()
})

export const linkKindCheck = (name: string, kind: AnyPgColumn) => check(name, sql`${kind} in ('entry', 'url')`)

/** `id` and `locale` of a `_locales` table (decision 0008); `parent_id` and the translated columns are generated. */
export const localeColumns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  locale: text('locale').notNull()
})
