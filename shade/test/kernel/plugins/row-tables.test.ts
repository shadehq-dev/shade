import { describe, expect, it } from 'vitest'
import { pluginRowTables } from '../../../kernel/plugins/row-tables.ts'
import entryProbe from '../../testing/fixtures/plugins/entry-probe/plugin.ts'

describe('a plugin\'s tables under row-level security', () => {
  it('gives every table of its collections, children and locales included, to the plugin, opened to content and the plugins module', () => {
    const tables = new Map(pluginRowTables(entryProbe).map(row => [row.table, row]))
    for (const name of ['entry_probe_pages', 'entry_probe_pages_versions_locales', 'entry_probe_menu_items', 'entry_probe_menu_versions_items_locales']) {
      expect(tables.get(name)).toMatchObject({ owner: 'plugin:entry-probe' })
      expect(tables.get(name)!.opened.map(opening => opening.to)).toEqual(['plugins', 'content'])
    }
  })
})
