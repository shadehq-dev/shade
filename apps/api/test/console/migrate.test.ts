import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { pgTable, uuid } from 'drizzle-orm/pg-core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { applyModuleRowSecurity, type AnyModule } from '@shadestack/core/installed'
import { listUpgrades, recordUpgrade, updateRebuildReason, type PendingMigrations } from '@shadestack/core/upgrades'
import { SHADE_VERSION } from '@shadestack/core/services'
import { migrateAsOwner, recordCoreMigrations, runMigrate, type MigrateDeps } from '../../src/console/migrate.ts'

describe('the migrate command', () => {
  const steps: string[] = []
  const out: string[] = []
  const err: string[] = []
  beforeEach(() => {
    steps.length = 0
    out.length = 0
    err.length = 0
  })
  const deps = (pending: PendingMigrations, parts: Partial<MigrateDeps> = {}): MigrateDeps => ({
    pending: async () => pending,
    backup: async () => {
      steps.push('backup')
      return 'backup-1'
    },
    migrate: async () => void steps.push('migrate'),
    record: async (applied, backupId) => void steps.push(`record ${applied.join(',')} ${backupId}`),
    out: line => void out.push(line),
    err: line => void err.push(line),
    ...parts
  })

  it('takes the backup, applies core\'s migrations and records them, in that order', async () => {
    expect(await runMigrate([], deps({ core: ['0001_a', '0002_b'], modules: {} }))).toBe(0)
    expect(steps).toEqual(['backup', 'migrate', 'record 0001_a,0002_b backup-1'])
    expect(out).toEqual(['Applied 2 migrations of core (0001_a, 0002_b), after backup backup-1. The modules\' run when SHADE starts.'])
  })

  it('does nothing when core\'s migrations are all applied', async () => {
    expect(await runMigrate([], deps({ core: [], modules: { shop: ['0002_x'] } }))).toBe(0)
    expect(steps).toEqual([])
    expect(out[0]).toMatch(/all applied/)
  })

  it('applies nothing when the backup fails', async () => {
    const failing = deps({ core: ['0001_a'], modules: {} }, {
      backup: async () => {
        throw new Error('The backup before the migrations failed, so they were not applied: no bucket')
      }
    })
    expect(await runMigrate([], failing)).toBe(1)
    expect(steps).toEqual([])
    expect(err).toEqual(['The backup before the migrations failed, so they were not applied: no bucket'])
  })

  it('says a history row it could not write, but the migrations are in', async () => {
    const unrecorded = deps({ core: ['0001_a'], modules: {} }, {
      record: async () => {
        throw new Error('lock timeout')
      }
    })
    expect(await runMigrate([], unrecorded)).toBe(0)
    expect(steps).toEqual(['backup', 'migrate'])
    expect(err).toEqual(['Could not record the migrations in the upgrade history: lock timeout'])
  })

  it('refuses arguments', async () => {
    expect(await runMigrate(['--modules'], deps({ core: ['0001_a'], modules: {} }))).toBe(1)
    expect(err[0]).toMatch(/usage: migrate/)
    expect(steps).toEqual([])
  })
})

describe('the upgrade history row of the migrate command', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(() => test.drop())

  it('keeps the versions of the row before it, so the start that follows records their change and its rebuild', async () => {
    await recordUpgrade(test.db, { shadeVersion: '0.0.9', modules: { shop: '1.0.0' }, migrations: { core: ['0000_base'], modules: {} }, ranBy: 'admin@a' })
    await recordCoreMigrations(test.db, ['0001_a'], 'backup-1', 'console@here')
    const [row] = await listUpgrades(test.db, { limit: 1 })
    expect(row).toMatchObject({ shadeFrom: '0.0.9', shadeTo: '0.0.9', modulesFrom: { shop: '1.0.0' }, modulesTo: { shop: '1.0.0' }, migrations: { core: ['0001_a'], modules: {} }, ranBy: 'console@here', backupId: 'backup-1' })
    expect(updateRebuildReason(row!)).toBeNull()
  })

  it('names this SHADE and no modules on a new database', async () => {
    await recordCoreMigrations(test.db, ['0000_base'], null, 'console@here')
    const [row] = await listUpgrades(test.db, { limit: 1 })
    expect(row).toMatchObject({ shadeFrom: null, shadeTo: SHADE_VERSION, modulesTo: {}, backupId: null })
  })
})

describe('the row-security step of the migrate command', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(() => test.drop())

  // Core's tables the module's columns point at, by name: what decides its openings.
  const contacts = pgTable('contacts', { id: uuid('id').primaryKey() })
  const accounts = pgTable('accounts', { id: uuid('id').primaryKey() })
  const referring = {
    name: 'console-referring',
    db: { tables: { notes: pgTable('console_referring_notes', { id: uuid('id').primaryKey(), contactId: uuid('contact_id').references(() => contacts.id), accountId: uuid('account_id').references(() => accounts.id) }) } }
  } as unknown as AnyModule

  /** Which places name the module: the policies on contacts and the narrow views' definitions. */
  async function openings(): Promise<string[]> {
    const rows = await test.owner.execute<{ place: string }>(sql`
      select 'contacts' as place from pg_policy p
        where p.polrelid = 'public.contacts'::regclass and pg_get_expr(p.polqual, p.polrelid) like '%package:console-referring%'
      union all
      select c.relname as place from pg_class c
        where c.relkind = 'v' and c.relnamespace = 'public'::regnamespace and pg_get_viewdef(c.oid) like '%package:console-referring%'
      order by 1`)
    return rows.map(row => row.place)
  }

  it('writes the installed modules\' openings and view readers as the admin\'s start does', async () => {
    await applyModuleRowSecurity(test.owner, [referring])
    const atStart = await openings()
    expect(atStart).toEqual(['accounts_for_packages', 'contacts', 'organisation_members_for_packages'])
    await migrateAsOwner(test.owner, fileURLToPath(new URL('../../../../shade/kernel/db/migrations', import.meta.url)), async () => [referring])
    expect(await openings()).toEqual(atStart)
  })
})
