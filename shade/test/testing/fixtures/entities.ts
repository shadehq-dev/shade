import { boolean, numeric, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { defineEntity, type EntityExportAccess, type EntityField } from '../../../kernel/entities/index.ts'
import { entityTableAccess } from '../../../kernel/entities/table-access.ts'
import { moduleData } from '../../../kernel/data/module-data.ts'
import { INVALID_INPUT, validation } from '../../../kernel/errors.ts'

/*
 * A record entity for core's tests (RS5b): `test-entities.widgets`, with a table of its own made as the generated
 * `entities.generated.sql.ts` would make it (id, the fields' columns, the times, who made it, the trash mark).
 * Test only: no instance has it. Used by shade/test/kernel/entities/records.test.ts (the generated service,
 * routes and permissions) and registered in shade/test/contract/service-access.test.ts (the dispatchers' lines).
 */

/** The test entity's main table. */
export const widgetsTable = pgTable('test_entity_widgets', {
  id: uuid('id').primaryKey().defaultRandom(),
  title: text('title'),
  amount: numeric('amount', { mode: 'number' }),
  published: boolean('published'),
  kind: text('kind'),
  ownerId: uuid('owner_id'),
  seoHeading: text('seo_heading'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid('created_by'),
  updatedBy: uuid('updated_by'),
  deletedAt: timestamp('deleted_at', { withTimezone: true })
})

/** The `CREATE TABLE` of `widgetsTable`, for a test database that makes it. */
export const CREATE_WIDGETS_TABLE = `CREATE TABLE test_entity_widgets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text, amount numeric, published boolean, kind text, owner_id uuid, seo_heading text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid, updated_by uuid, deleted_at timestamptz
)`

/** The test entity: a record with a row condition, the trash, a reference to an account and a save check. */
export const widgetsEntity = defineEntity({
  name: 'widgets',
  module: 'test-entities',
  label: { singular: 'Widget', plural: 'Widgets' },
  behaviour: 'record',
  conditions: ['own'],
  trash: true,
  // The field kinds' own options (`required`, `options`, nested `fields`) pass through as they are.
  fields: [
    { kind: 'text', name: 'title', label: 'Title', required: true, maxLength: 100 },
    { kind: 'number', name: 'amount', label: 'Amount' },
    { kind: 'toggle', name: 'published', label: 'Published' },
    { kind: 'select', name: 'kind', label: 'Kind', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }] },
    { kind: 'text', name: 'owner', label: 'Owner', refersTo: 'accounts' },
    { kind: 'group', name: 'seo', label: 'SEO', fields: [{ kind: 'text', name: 'heading', label: 'SEO heading', maxLength: 120 }] }
  ] as unknown as EntityField[],
  checks: [
    async (_ctx, _db, _entity, _id, data) => {
      if (data.title === 'forbidden') throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'data.title', message: 'A forbidden title' }])
    }
  ]
})

/** The second test entity's main table (RS5c): no trash mark, so its delete removes the row. */

export const gadgetsTable = pgTable('test_entity_gadgets', {
  id: uuid('id').primaryKey().defaultRandom(),
  title: text('title'),
  note: text('note'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid('created_by'),
  updatedBy: uuid('updated_by')
})

/** The `CREATE TABLE` of `gadgetsTable`, for a test database that makes it. */

export const CREATE_GADGETS_TABLE = `CREATE TABLE test_entity_gadgets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text, note text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid, updated_by uuid
)`

/**
 * The second test entity (RS5c): a record that asks for its events' external view and holds a personal field, so the
 * tests prove the external view never carries the personal field and webhooks offer only the declared external events.
 */

export const gadgetsEntity = defineEntity({
  name: 'gadgets',
  module: 'test-entities',
  label: { singular: 'Gadget', plural: 'Gadgets' },
  behaviour: 'record',
  events: { external: true },
  fields: [
    { kind: 'text', name: 'title', label: 'Title', required: true, maxLength: 100 },
    { kind: 'text', name: 'note', label: 'Note', personal: 'free text' }
  ] as unknown as EntityField[]
})

/**
 * RS5d: the test entity's access for the instance's export, run as the test module through its own `own(...)`.
 */
export const widgetsExportAccess: EntityExportAccess = (() => {
  const access = entityTableAccess(widgetsTable)
  const own = moduleData('test-entities').own
  return { rows: own(access.rows), insert: own(access.insert) }
})()
