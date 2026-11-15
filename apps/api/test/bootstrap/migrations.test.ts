import type { Database } from '@shadestack/core/db'
import { readJournal } from '@shadestack/core/upgrades'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { createLifecycle } from '../../src/bootstrap/lifecycle.ts'
import { waitForMigrations } from '../../src/bootstrap/migrations.ts'

const MIGRATIONS = fileURLToPath(new URL('../../../../shade/kernel/db/migrations', import.meta.url))
const PLUGIN = fileURLToPath(new URL('../../../../shade/test/testing/fixtures/plugins/loader-test/migrations', import.meta.url))

describe('waitForMigrations', () => {
  const core = { core: MIGRATIONS }
  /** A database whose drizzle history tables hold these rows by table, which may change while the container waits. */
  const dbWith = (rows: (table: string) => { created_at: string }[]) => ({
    $client: { unsafe: async (query: string) => rows(/drizzle\."([^"]+)"/.exec(query)?.[1] ?? '') }
  }) as unknown as Database
  const stamps = async (folder: string) => (await readJournal(folder)).map(entry => ({ created_at: String(entry.when) }))

  it('is ready at once when every migration of the image is applied', async () => {
    const all = await stamps(MIGRATIONS)
    const lifecycle = createLifecycle()
    await waitForMigrations({ db: dbWith(() => all), lifecycle }, core, { waitMs: 1000 })
    expect(lifecycle.migrations).toBe('applied')
  })

  it('says not ready while it waits, and is ready once the admin has migrated', async () => {
    const all = await stamps(MIGRATIONS)
    let applied: { created_at: string }[] = []
    const lifecycle = createLifecycle()
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      const waiting = waitForMigrations({ db: dbWith(() => applied), lifecycle }, core, { waitMs: 60_000, everyMs: 20 })
      await new Promise(resolve => setTimeout(resolve, 80))
      expect(lifecycle.migrations).toBe('waiting')
      applied = all
      await waiting
      expect(lifecycle.migrations).toBe('applied')
    } finally {
      info.mockRestore()
    }
  })

  it('waits for a plugin\'s migrations in its own history table too (decision 0002 point 15.2)', async () => {
    const plugin = await stamps(PLUGIN)
    let applied: { created_at: string }[] = []
    const lifecycle = createLifecycle()
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      const db = dbWith(table => table === '__drizzle_migrations_loader_test' ? applied : [])
      const waiting = waitForMigrations({ db, lifecycle }, { plugins: [{ name: 'loader-test', folder: PLUGIN }] }, { waitMs: 60_000, everyMs: 20 })
      await new Promise(resolve => setTimeout(resolve, 80))
      expect(lifecycle.migrations).toBe('waiting')
      applied = plugin
      await waiting
      expect(lifecycle.migrations).toBe('applied')
    } finally {
      info.mockRestore()
    }
  })

  it('gives up with what to do after the deadline, naming the first missing migration', async () => {
    const lifecycle = createLifecycle()
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      const error = await waitForMigrations({ db: dbWith(() => []), lifecycle }, core, { waitMs: 50, everyMs: 20 }).then(() => null, (cause: unknown) => cause as Error)
      expect(error?.message).toContain('is missing')
      expect(error?.message).toContain('0000_baseline')
      expect(error?.message).toContain('MIGRATE_ON_START')
      const plugin = await waitForMigrations({ db: dbWith(() => []), lifecycle }, { plugins: [{ name: 'loader-test', folder: PLUGIN }] }, { waitMs: 50, everyMs: 20 }).then(() => null, (cause: unknown) => cause as Error)
      expect(plugin?.message).toContain('(loader-test: 0000_init)')
    } finally {
      info.mockRestore()
    }
  })

  it('stops waiting when the container is told to stop', async () => {
    const lifecycle = createLifecycle()
    lifecycle.stopping = true
    await waitForMigrations({ db: dbWith(() => []), lifecycle }, core, { waitMs: 60_000 })
  })
})
