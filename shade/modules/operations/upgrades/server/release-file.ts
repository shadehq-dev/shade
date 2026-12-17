import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fromZodError, validation } from '../../../../kernel/errors.ts'
import { readJournal } from '../../../../kernel/upgrades/migrations.ts'
import { MAX_RELEASE_FILE_BYTES, OperatorSteps, ReleaseFile } from '../shared/release.ts'

/*
 * Making and reading the release file (decision 0004 point 6, batch UP1; `shared/release.ts`). A release makes it from
 * the checkout or the image (`pnpm release-file`); the update preview reads one an admin uploads, untrusted.
 */

/** What each migration changes: the second cell of its row in the migrations' README (`| \`<tag>\` | <what> | <why> |`). */
export function migrationNotes(readme: string): Map<string, string> {
  const notes = new Map<string, string>()
  for (const line of readme.split('\n')) {
    const row = /^\| `(\d{4}_[a-z0-9_]+)` \|(.*)$/.exec(line.trimEnd())
    if (!row) continue
    const [what = ''] = row[2]!.replace(/\|\s*$/, '').split(' | ')
    notes.set(row[1]!, what.trim().slice(0, 2000))
  }
  return notes
}

/** The release file of `version`, from core's migrations folder (its journal and README) and the operator steps file. */
export async function buildReleaseFile(options: { version: string, migrationsDir: string, operatorStepsFile: string }): Promise<ReleaseFile> {
  const [journal, readme, steps] = await Promise.all([
    readJournal(options.migrationsDir),
    readFile(join(options.migrationsDir, 'README.md'), 'utf8'),
    readFile(options.operatorStepsFile, 'utf8')
  ])
  const notes = migrationNotes(readme)
  return ReleaseFile.parse({
    format: 1,
    shade: options.version,
    migrations: journal.map(entry => ({ tag: entry.tag, when: entry.when, note: notes.get(entry.tag) ?? '' })),
    steps: OperatorSteps.parse(JSON.parse(steps)).releases
  })
}

/**
 * Reads an uploaded release file: at most `MAX_RELEASE_FILE_BYTES`, JSON, and the schema. VALIDATION
 * (`upgrades.errors.*`) for anything else: it comes from outside.
 */
export function readReleaseFile(text: string): ReleaseFile {
  if (Buffer.byteLength(text, 'utf8') > MAX_RELEASE_FILE_BYTES) throw validation({ key: 'upgrades.errors.tooLarge', params: { kb: MAX_RELEASE_FILE_BYTES / 1024 } }, `A release file is at most ${MAX_RELEASE_FILE_BYTES / 1024} KB`)
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw validation({ key: 'upgrades.errors.notJson' }, 'This is not a release file: it is not JSON')
  }
  const parsed = ReleaseFile.safeParse(json)
  if (!parsed.success) throw fromZodError(parsed.error, 'This is not a release file SHADE can read', { key: 'upgrades.errors.notRelease' })
  return parsed.data
}
