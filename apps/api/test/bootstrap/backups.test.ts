import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { backupOptionsFor, backupSchedulesFor, pgEnvironment, streamOf } from '../../src/bootstrap/backups.ts'
import { loadConfig } from '../../src/config.ts'

const node = process.execPath
const collect = async (source: AsyncIterable<Uint8Array>) => {
  const parts: Buffer[] = []
  for await (const part of source) parts.push(Buffer.from(part))
  return Buffer.concat(parts).toString()
}
const BASE = { DATABASE_URL: 'postgres://shade:p%40ss%2Fword@db.example.org:5433/shade?sslmode=require', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:secret@redis:6379' }
const BACKUPS = { ...BASE, SHADE_BACKUP_URL: 's3://voorbeeld-backups', SHADE_BACKUP_KEY: randomBytes(32).toString('base64'), SHADE_BACKUP_S3_ACCESS_KEY_ID: 'id', SHADE_BACKUP_S3_SECRET_ACCESS_KEY: 'secret' }

describe('streaming a child process (pg_dump, tar)', () => {
  it('streams its output, in as many pieces as it wrote', async () => {
    const out = streamOf(node, ['-e', 'process.stdout.write("one ");setTimeout(()=>process.stdout.write("two"),50)'], {})
    expect(await collect(out)).toBe('one two')
  })

  it('throws, with the end of its error output, when it exits with an error after writing some: a half dump is never good', async () => {
    const out = streamOf(node, ['-e', 'process.stdout.write("half");console.error("pg_dump: error: out of memory");process.exit(3)'], {})
    await expect(collect(out)).rejects.toThrow(/failed \(exit 3\): pg_dump: error: out of memory/)
  })

  it('throws when the program is not there, and stops the process when the reader stops', async () => {
    await expect(collect(streamOf('shade-no-such-program', [], {}))).rejects.toThrow()
    // The generator's cleanup kills the child, so this test does not leave a process running.
    const slow = streamOf(node, ['-e', 'setInterval(()=>process.stdout.write("x".repeat(1000)),10)'], {})
    for await (const chunk of slow) {
      expect(chunk.length).toBeGreaterThan(0)
      break
    }
  })
})

describe('the settings for pg_dump', () => {
  it('come from DATABASE_URL as PG* variables, so the password is on no command line', () => {
    expect(pgEnvironment(BASE.DATABASE_URL, '/usr/bin')).toEqual({ PATH: '/usr/bin', PGHOST: 'db.example.org', PGPORT: '5433', PGUSER: 'shade', PGPASSWORD: 'p@ss/word', PGDATABASE: 'shade', PGSSLMODE: 'require' })
    expect(pgEnvironment('postgres://shade:shade@postgres:5432/shade', '').PGSSLMODE).toBeUndefined()
  })

  it('are built only where an operator gave a target, and then the worker gets both schedules', () => {
    expect(backupOptionsFor(loadConfig(BASE))).toBeNull()
    const db = {} as never
    expect(backupSchedulesFor(loadConfig(BASE), db)).toEqual([])
    const schedules = backupSchedulesFor(loadConfig(BACKUPS), db)
    expect(schedules.map(schedule => schedule.name)).toEqual(['backups.run', 'backups.check'])
    expect(schedules[0]).toMatchObject({ cron: '0 3 * * *' })
    expect(schedules[1]).toMatchObject({ intervalMs: 600_000 })
    // A snapshot id goes on a command line: only what Postgres writes is accepted.
    const options = backupOptionsFor(loadConfig(BACKUPS))!
    expect(() => options.dump('00000003-0000001B-1; rm -rf /')).toThrow('not one')
  })
})
