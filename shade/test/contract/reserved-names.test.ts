import { getTableName, is } from 'drizzle-orm'
import { PgTable } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import { RESERVED_NAMES, validatePlugin } from '../../exports/plugins-all.ts'
import * as tables from '../../exports/tables-all.ts'

const coreTables = Object.values(tables).filter(table => is(table, PgTable)).map(table => getTableName(table as PgTable))

describe('plugin names core keeps (review kernel 2)', () => {
  it('reserves the first word of every core table, so the list is never behind', () => {
    const missing = [...new Set(coreTables.map(table => table.split('_')[0]!))].filter(word => !RESERVED_NAMES.has(word))
    expect(missing, 'add these to RESERVED_NAMES in kernel/plugins/loader.ts').toEqual([])
  })

  it('refuses a plugin whose tables would start like core\'s, under any name', () => {
    const plugin = (name: string) => () => validatePlugin({ name, version: '1.0.0', description: 'Test only' })
    for (const name of ['plugin', 'queue', 'webhook', 'security', 'idempotency']) expect(plugin(name), name).toThrow(`name "${name}" is reserved by core`)
    expect(plugin('error-log')).toThrow('its tables would start like core\'s error_log')
    expect(plugin('plugin-kv')).toThrow('reserved by core')
    expect(plugin('webhook-deliveries')).toThrow('its tables would start like core\'s webhook_deliveries')
    expect(plugin('shop')).not.toThrow()
  })
})
