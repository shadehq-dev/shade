import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { backupOptionsFor, backupSchedulesFor, pgEnvironment, pipeInto, rehearsalOptionsFor, streamOf } from '../../src/bootstrap/backups.ts'
import { loadConfig } from '../../src/config.ts'

const node = process.execPath
const collect = async (source: AsyncIterable<Uint8Array>) => {
  const parts: Buffer[] = []
  for await (const part of source) parts.push(Buffer.from(part))
  return Buffer.concat(parts).toString()
}
const BASE = { DATABASE_URL: 'postgres://shade:p%40ss%2Fword@db.example.org:5433/shade?sslmode=require', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:secret@redis:6379' }
const BACKUPS = { ...BASE, DATABASE_BACKUP_URL: 'postgres://shade_backup:backup@db.example.org:5433/shade', SHADE_BACKUP_URL: 's3://voorbeeld-backups', SHADE_BACKUP_KEY: randomBytes(32).toString('base64'), SHADE_BACKUP_S3_ACCESS_KEY_ID: 'id', SHADE_BACKUP_S3_SECRET_ACCESS_KEY: 'secret' }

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

describe('giving a stream to a child process (pg_restore, tar -x)', () => {
  const echo = ['-e', 'let n=0;process.stdin.on("data",c=>n+=c.length).on("end",()=>{console.error("got "+n);process.exit(Number(process.env.EXIT||0))})']
  async function* pieces(count: number) {
    for (let index = 0; index < count; index++) yield Buffer.alloc(100_000, index)
  }

  it('hands it all the bytes and waits for it to end', async () => {
    await expect(pipeInto(node, echo, { EXIT: '0' }, pieces(30))).resolves.toBeUndefined()
  })

  it('throws, with what it said, when it ends with an error, and when it stops reading early', async () => {
    await expect(pipeInto(node, echo, { EXIT: '4' }, pieces(3))).rejects.toThrow(/failed \(exit 4\): got 300000/)
    await expect(pipeInto(node, ['-e', 'console.error("pg_restore: error: bad dump");process.exit(1)'], {}, pieces(300))).rejects.toThrow(/exit 1\): pg_restore: error: bad dump/)
    await expect(pipeInto('shade-no-such-program', [], {}, pieces(1))).rejects.toThrow()
  })

  it('stops the process when the stream it is given throws', async () => {
    async function* broken() {
      yield Buffer.from('some')
      throw new Error('the dump failed')
    }
    await expect(pipeInto(node, ['-e', 'setInterval(()=>{},1000)'], {}, broken())).rejects.toThrow('the dump failed')
  })
})

describe('the settings for pg_dump', () => {
  it('come from DATABASE_URL as PG* variables, so the password is on no command line', () => {
    expect(pgEnvironment(BASE.DATABASE_URL, '/usr/bin')).toEqual({ PATH: '/usr/bin', PGHOST: 'db.example.org', PGPORT: '5433', PGUSER: 'shade', PGPASSWORD: 'p@ss/word', PGDATABASE: 'shade', PGSSLMODE: 'require' })
    expect(pgEnvironment('postgres://shade:shade@postgres:5432/shade', '').PGSSLMODE).toBeUndefined()
  })

  it('are built only where an operator gave a target, and then the worker gets both schedules', () => {
    expect(backupOptionsFor(loadConfig(BASE), BASE.DATABASE_URL)).toBeNull()
    const db = {} as never
    const zone = async () => 'Europe/Amsterdam'
    expect(backupSchedulesFor(loadConfig(BASE), db, () => db, zone)).toEqual([])
    const schedules = backupSchedulesFor(loadConfig(BACKUPS), db, () => db, zone)
    expect(schedules.map(schedule => schedule.name)).toEqual(['backups.run', 'backups.check'])
    expect(schedules[0]).toMatchObject({ intervalMs: 300_000 })
    expect(schedules[1]).toMatchObject({ intervalMs: 600_000 })
    // A snapshot id goes on a command line: only what Postgres writes is accepted.
    // The rehearsal has a scratch database only when the operator gave one.
    expect(rehearsalOptionsFor(loadConfig(BACKUPS))).toBeNull()
    expect(backupSchedulesFor(loadConfig({ ...BACKUPS, SHADE_BACKUP_REHEARSAL_DATABASE_URL: 'postgres://r:r@scratch:5432/rehearsal' }), db, () => db, zone).map(schedule => schedule.name)).toEqual(['backups.run', 'backups.check', 'backups.rehearse'])
    const options = backupOptionsFor(loadConfig(BACKUPS), BACKUPS.DATABASE_BACKUP_URL)!
    expect(() => options.dump('00000003-0000001B-1; rm -rf /')).toThrow('not one')
  })
})
