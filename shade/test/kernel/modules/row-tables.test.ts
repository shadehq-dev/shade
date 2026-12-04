import { pgTable, uuid } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import { organisations } from '../../../exports/tables-all.ts'
import type { AnyModule } from '../../../kernel/modules/define.ts'
import { moduleRowTables } from '../../../kernel/modules/row-tables.ts'
import entryProbe from '../../testing/fixtures/modules/entry-probe/module.ts'

describe('a plugin\'s tables under row-level security', () => {
  it('gives every table of its collections, children and locales included, to the plugin, opened to content and the plugins module', () => {
    const tables = new Map(moduleRowTables(entryProbe).map(row => [row.table, row]))
    for (const name of ['entry_probe_pages', 'entry_probe_pages_versions_locales', 'entry_probe_menu_items', 'entry_probe_menu_versions_items_locales']) {
      expect(tables.get(name)).toMatchObject({ owner: 'package:entry-probe' })
      expect(tables.get(name)!.opened.map(opening => opening.to)).toEqual(['packages', 'content'])
    }
  })

  it('opens a table whose rows go with an organisation to accounts, for select, and one that keeps them to nobody', () => {
    const plugin = {
      name: 'org-tables',
      db: {
        tables: {
          goes: pgTable('org_tables_goes', { id: uuid('id').primaryKey(), organisationId: uuid('organisation_id').references(() => organisations.id, { onDelete: 'cascade' }) }),
          stays: pgTable('org_tables_stays', { id: uuid('id').primaryKey(), organisationId: uuid('organisation_id').references(() => organisations.id, { onDelete: 'set null' }) })
        }
      }
    } as unknown as AnyModule
    const tables = new Map(moduleRowTables(plugin).map(row => [row.table, row]))
    expect(tables.get('org_tables_goes')!.opened).toContainEqual(expect.objectContaining({ to: 'accounts', verbs: ['select'] }))
    expect(tables.get('org_tables_stays')!.opened.map(opening => opening.to)).toEqual(['packages'])
    expect(tables.has('organisations')).toBe(false)
  })
})
