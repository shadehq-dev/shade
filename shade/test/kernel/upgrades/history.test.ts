import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from '../../../kernel/db/testing.ts'
import { listUpgrades, recordUpgrade, updateRebuildReason, type UpgradeRecord, type UpgradeReport } from '../../../kernel/upgrades/history.ts'

describe('the upgrade history (decision 0002 point 6)', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  const report = (over: Partial<UpgradeReport> = {}): UpgradeReport => ({
    shadeVersion: '0.1.0',
    plugins: { shop: '1.0.0' },
    migrations: { core: [], plugins: {} },
    ranBy: 'admin@abc123',
    ...over
  })

  it('writes the first start as a row with no version before', async () => {
    const row = await recordUpgrade(test.db, report({ migrations: { core: ['0000_baseline'], plugins: { shop: ['0000_shop'] } } }))
    expect(row).toMatchObject({
      shadeFrom: null,
      shadeTo: '0.1.0',
      pluginsFrom: {},
      pluginsTo: { shop: '1.0.0' },
      migrations: { core: ['0000_baseline'], plugins: { shop: ['0000_shop'] } },
      ranBy: 'admin@abc123',
      backupId: null
    })
  })

  it('keeps the backup taken before the migrations', async () => {
    const row = await recordUpgrade(test.db, report({ migrations: { core: ['0001_x'], plugins: {} }, backupId: 'backup-20261124T030000Z-from-0000' }))
    expect(row?.backupId).toBe('backup-20261124T030000Z-from-0000')
  })

  it('writes nothing for a restart that changed nothing', async () => {
    await recordUpgrade(test.db, report())
    expect(await recordUpgrade(test.db, report())).toBeNull()
    expect(await listUpgrades(test.db)).toHaveLength(1)
  })

  it('writes a row for a new SHADE version, a plugin installed, updated or removed, or a migration applied, with the versions before', async () => {
    const first = await recordUpgrade(test.db, report())
    const shade = await recordUpgrade(test.db, report({ shadeVersion: '0.2.0' }))
    expect(shade).toMatchObject({ shadeFrom: '0.1.0', shadeTo: '0.2.0' })
    const updated = await recordUpgrade(test.db, report({ shadeVersion: '0.2.0', plugins: { shop: '1.1.0', forms: '1.0.0' } }))
    expect(updated).toMatchObject({ pluginsFrom: { shop: '1.0.0' }, pluginsTo: { shop: '1.1.0', forms: '1.0.0' } })
    const removed = await recordUpgrade(test.db, report({ shadeVersion: '0.2.0', plugins: { shop: '1.1.0' } }))
    expect(removed).toMatchObject({ pluginsFrom: { shop: '1.1.0', forms: '1.0.0' }, pluginsTo: { shop: '1.1.0' } })
    const migrated = await recordUpgrade(test.db, report({ shadeVersion: '0.2.0', plugins: { shop: '1.1.0' }, migrations: { core: [], plugins: { shop: ['0003_x'], forms: [] } } }))
    expect(migrated?.migrations).toEqual({ core: [], plugins: { shop: ['0003_x'] } })
    // Newest first.
    expect((await listUpgrades(test.db)).map(row => row.id)).toEqual([migrated, removed, updated, shade, first].map(row => row!.id))
  })

  it('writes one row when two containers record the same upgrade at once', async () => {
    await recordUpgrade(test.db, report())
    const rows = await Promise.all([recordUpgrade(test.db, report({ shadeVersion: '0.2.0' })), recordUpgrade(test.db, report({ shadeVersion: '0.2.0' }))])
    expect(rows.filter(Boolean)).toHaveLength(1)
  })
})

describe('the rebuild after an update (decision 0002 point 5)', () => {
  const row = (over: Partial<UpgradeRecord> = {}): UpgradeRecord => ({
    id: 'row-1',
    shadeFrom: '0.1.0',
    shadeTo: '0.1.0',
    pluginsFrom: { shop: '1.0.0' },
    pluginsTo: { shop: '1.0.0' },
    migrations: { core: [], plugins: {} },
    ranBy: 'admin@abc123',
    backupId: null,
    ranAt: new Date('2026-11-24T12:00:00Z'),
    ...over
  })

  it('asks for a rebuild when the SHADE version changed, naming both versions', () => {
    expect(updateRebuildReason(row({ shadeTo: '0.2.0' }))).toBe('update: SHADE 0.1.0 to 0.2.0')
  })

  it('asks for a rebuild when a plugin was installed, updated or removed', () => {
    expect(updateRebuildReason(row({ pluginsFrom: { shop: '1.0.0', forms: '1.0.0' }, pluginsTo: { shop: '1.1.0', website: '2.0.0' } })))
      .toBe('update: shop 1.0.0 to 1.1.0, website 2.0.0 installed, forms 1.0.0 removed')
  })

  it('asks for none on the first start or when only migrations ran', () => {
    expect(updateRebuildReason(row({ shadeFrom: null, pluginsFrom: {} }))).toBeNull()
    expect(updateRebuildReason(row({ migrations: { core: ['0036_x'], plugins: {} } }))).toBeNull()
  })

  it('keeps the reason to one line of at most 200 characters', () => {
    const many = Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`plugin-${index}`, '1.0.0']))
    const reason = updateRebuildReason(row({ pluginsFrom: {}, pluginsTo: many }))
    expect(reason?.length).toBeLessThanOrEqual(200)
    expect(reason).toMatch(/^update: plugin-0 1\.0\.0 installed, /)
  })
})
