import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { buildReleaseFile, migrationNotes, readReleaseFile } from '../../../../../modules/operations/upgrades/server/release-file.ts'
import { MAX_RELEASE_FILE_BYTES, OperatorSteps, type ReleaseFile } from '../../../../../modules/operations/upgrades/shared/release.ts'
import { readJournal } from '../../../../../kernel/upgrades/migrations.ts'
import { SHADE_VERSION } from '../../../../../kernel/version.ts'

/*
 * The release file (decision 0004 point 6, batch UP1): made from core's migrations and the operator steps, and read,
 * untrusted, when an admin uploads one.
 */

const MIGRATIONS = fileURLToPath(new URL('../../../../../kernel/db/migrations', import.meta.url))
const STEPS = fileURLToPath(new URL('../../../../../../docs/releases/operator-steps.json', import.meta.url))
const scratch = mkdtempSync(join(tmpdir(), 'shade-release-file-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const release = (over: Partial<ReleaseFile> = {}): ReleaseFile => ({ format: 1, shade: '0.2.0', migrations: [], steps: [], ...over })

describe('the release file', () => {
  it('is made from core\'s journal with each migration\'s README line, and the operator steps', async () => {
    const file = await buildReleaseFile({ version: SHADE_VERSION, migrationsDir: MIGRATIONS, operatorStepsFile: STEPS })
    expect(file.shade).toBe(SHADE_VERSION)
    const journal = await readJournal(MIGRATIONS)
    expect(file.migrations.map(migration => migration.tag)).toEqual(journal.map(entry => entry.tag))
    expect(file.migrations.find(migration => migration.tag === '0034_upgrades_backup_id')?.note).toContain('upgrade_history.backup_id')
    expect(file.migrations.every(migration => migration.note.length > 0)).toBe(true)
    // What it writes reads back.
    expect(readReleaseFile(JSON.stringify(file))).toEqual(file)
  })

  it('keeps SHADE\'s operator steps file in its schema', async () => {
    const { readFile } = await import('node:fs/promises')
    expect(OperatorSteps.safeParse(JSON.parse(await readFile(STEPS, 'utf8'))).success).toBe(true)
  })

  it('carries the needs-maintenance mark of a release, and takes no other value for it', () => {
    const marked = release({ steps: [{ version: '0.2.0', steps: [], needsMaintenance: true }, { version: '0.3.0', steps: [{ text: 'Set X.' }] }] })
    expect(readReleaseFile(JSON.stringify(marked))).toEqual(marked)
    for (const needsMaintenance of [false, 'yes', 1]) {
      expect(() => readReleaseFile(JSON.stringify(release({ steps: [{ version: '0.2.0', steps: [], needsMaintenance } as never] })))).toThrow()
    }
  })

  it('takes the second cell of a README row as the note', () => {
    const notes = migrationNotes('| Migration | What | Why |\n| --- | --- | --- |\n| `0001_x` | A column `a` | Because |\n| `0002_y` | Drops `b` |\nnot a row')
    expect([...notes]).toEqual([['0001_x', 'A column `a`'], ['0002_y', 'Drops `b`']])
  })

  it('refuses steps that are not in the schema', async () => {
    const dir = join(scratch, 'bad-steps')
    mkdirSync(dir)
    writeFileSync(join(dir, 'steps.json'), JSON.stringify({ releases: [{ version: 'next', steps: [] }] }))
    await expect(buildReleaseFile({ version: '0.2.0', migrationsDir: MIGRATIONS, operatorStepsFile: join(dir, 'steps.json') })).rejects.toThrow()
  })

  it('reads an upload only when it is small enough, JSON and a release file', () => {
    expect(readReleaseFile(JSON.stringify(release())).shade).toBe('0.2.0')
    const code = (text: string) => {
      try {
        readReleaseFile(text)
        return null
      } catch (error) {
        return (error as { code?: string, keyed?: { key: string } }).code
      }
    }
    expect(code('x'.repeat(MAX_RELEASE_FILE_BYTES + 1))).toBe('VALIDATION')
    expect(code('{ not json')).toBe('VALIDATION')
    expect(code(JSON.stringify({ ...release(), format: 2 }))).toBe('VALIDATION')
    expect(code(JSON.stringify({ ...release(), extra: true }))).toBe('VALIDATION')
    expect(code(JSON.stringify(release({ steps: [{ version: '0.2.0', steps: [{ text: '' }] }] })))).toBe('VALIDATION')
    expect(code(JSON.stringify(release({ migrations: [{ tag: '../etc', when: 1, note: '' }] })))).toBe('VALIDATION')
  })
})
