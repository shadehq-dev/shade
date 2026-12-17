import { getTableName, is } from 'drizzle-orm'
import { PgTable } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import { reservedNames, validateModule } from '../../exports/installed-all.ts'
import * as tables from '../../exports/tables-all.ts'

const coreTables = Object.values(tables).filter(table => is(table, PgTable)).map(table => getTableName(table as PgTable))

describe('plugin names core keeps (review kernel 2)', () => {
  it('reserves the first word of every core table, so the list is never behind', () => {
    const missing = [...new Set(coreTables.map(table => table.split('_')[0]!))].filter(word => !reservedNames().has(word))
    expect(missing, 'add these to RESERVED_WORDS in kernel/modules/loader.ts').toEqual([])
  })

  it('refuses a module whose tables would start like core\'s, under any name', () => {
    const plugin = (name: string) => () => validateModule({ name, version: '1.0.0', description: 'Test only' })
    for (const name of ['plugin', 'queue', 'webhook', 'security', 'idempotency']) expect(plugin(name), name).toThrow(`name "${name}" is reserved by core`)
    expect(plugin('error-log')).toThrow('its tables would start like core\'s error_log')
    expect(plugin('module-kv')).toThrow('reserved by core')
    expect(plugin('webhook-deliveries')).toThrow('its tables would start like core\'s webhook_deliveries')
    expect(plugin('shop')).not.toThrow()
  })

  it('reserves every module\'s name and part and every declared namespace, as the modules registered them', () => {
    const plugin = (name: string) => () => validateModule({ name, version: '1.0.0', description: 'Test only' })
    // A module, a part, a module's namespace that is not its name, the kernel's own namespace. `packages` since RS9g: the
    // module manager's module is named packages, so no installed module may take it.
    for (const name of ['operations', 'delivery', 'retention', 'dashboard', 'tokens', 'rebuild', 'private', 'maintenance', 'upgrades', 'instance', 'collections', 'modules', 'packages']) {
      expect(reservedNames().has(name), name).toBe(true)
      expect(plugin(name), name).toThrow(`name "${name}" is reserved by core`)
    }
  })
})
