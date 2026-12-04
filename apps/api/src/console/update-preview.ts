/**
 * The update preview from the command line (decision 0004 point 6, batch UP1): what updating this instance to a release
 * means, before anything changes. The same plan as Settings, Updates: the operator steps of the releases in between,
 * core's migrations the database lacks, the installed modules that won't run after it, the background data migrations
 * not done and the modules whose marks block. It reads only: nothing is written or run.
 *
 * Usage (from the repository root or apps/api; in the production container: `node console/update-preview.mjs`):
 *   node console/update-preview.mjs [<release file>] [--json]   previews the update to that release; without a file,
 *                                                                to this image's own (run the new image's console
 *                                                                against the database before switching to it)
 *   node console/update-preview.mjs --write <file>              writes this image's release file (a release attaches it)
 *
 * It needs DATABASE_URL to preview, and MIGRATIONS_DIR and OPERATOR_STEPS_FILE for this image's own file (the image
 * sets both). The version it compares with is the database's last recorded upgrade, else this image's.
 *
 * Exit code: 0 ready, 2 a module would be left out or something blocks, 1 refused or failed.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createDb, type Database } from '@shadestack/core/db'
import { buildReleaseFile, isShadeError, planUpdate, readReleaseFile, SHADE_VERSION } from '@shadestack/core/services'
import type { ReleaseFile, UpdatePreview } from '@shadestack/core/schema'
import { listUpgrades } from '@shadestack/core/upgrades'
import { readDatabaseUrl, readReleasePaths } from '../config.ts'
import { loadEnvFiles } from '../env-file.ts'

const USAGE = 'usage: update-preview [<release file>] [--json] | --write <file>'

export interface UpdatePreviewDeps {
  /** This image's release file. */
  ownRelease: () => Promise<ReleaseFile>
  /** A file's text. */
  read: (path: string) => Promise<string>
  write: (path: string, text: string) => Promise<void>
  /** The version the instance runs and the plan for `file`. */
  plan: (file: ReleaseFile) => Promise<UpdatePreview>
  out: (line: string) => void
}

/** The preview as lines for a terminal. */
export function previewLines(preview: UpdatePreview): string[] {
  const lines = [`SHADE ${preview.from} to ${preview.to}`]
  if (preview.direction === 'same') lines.push('This instance runs this version already.')
  if (preview.direction === 'older') lines.push('This release is older than the version this instance runs: going back is a restore, which this preview does not cover.')
  const section = <T>(title: string, items: readonly T[], line: (item: T) => string, none: string) => {
    lines.push('', items.length ? `${title} (${items.length}):` : none)
    for (const item of items) lines.push(`  ${line(item)}`)
  }
  section('Steps for the operator', preview.steps, step => `${step.version}: ${step.text}${step.plugins.length ? ` (with ${step.plugins.join(', ')})` : ''}`, 'No steps for the operator.')
  section('Migrations it will run', preview.migrations, migration => `${migration.tag}${migration.note ? `: ${migration.note}` : ''}`, 'No migrations to run.')
  section('Modules that won\'t run after it', preview.plugins, plugin => `${plugin.name} ${plugin.version}: ${plugin.problem}`, 'Every installed plugin will run.')
  section('Background data migrations not done', preview.openDataMigrations, task => `${task.id} (version ${task.version}, ${task.state ?? 'not started'})`, 'No background data migrations open.')
  section('Blocking', preview.blocking, block => `${block.plugin} ${block.version}: ${block.problem}`, 'Nothing blocks.')
  lines.push('', preview.ready ? 'Ready: nothing would be left out.' : 'Not ready: update the plugins above first, or they stop running after the update.')
  return lines
}

/** Runs the command; returns the exit code. */
export async function runUpdatePreview(argv: string[], deps: UpdatePreviewDeps): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({ args: argv, options: { json: { type: 'boolean' }, write: { type: 'string' } }, allowPositionals: true, strict: true })
  } catch {
    deps.out(USAGE)
    return 1
  }
  const { positionals, values } = parsed
  if (positionals.length > 1 || (values.write !== undefined && (positionals.length || values.json))) {
    deps.out(USAGE)
    return 1
  }
  try {
    if (values.write !== undefined) {
      const own = await deps.ownRelease()
      await deps.write(values.write, `${JSON.stringify(own, null, 2)}\n`)
      deps.out(`Wrote the release file of SHADE ${own.shade} to ${values.write}.`)
      return 0
    }
    const file = positionals[0] ? readReleaseFile(await deps.read(positionals[0])) : await deps.ownRelease()
    const preview = await deps.plan(file)
    if (values.json) deps.out(JSON.stringify(preview, null, 2))
    else for (const line of previewLines(preview)) deps.out(line)
    return preview.ready ? 0 : 2
  } catch (error) {
    if (!isShadeError(error)) throw error
    deps.out(`${error.code}: ${error.message}`)
    for (const issue of error.issues ?? []) deps.out(`  ${issue.path ? `${issue.path}: ` : ''}${issue.message}`)
    return 1
  }
}

async function main(argv: string[]): Promise<number> {
  loadEnvFiles()
  const paths = readReleasePaths()
  const ownRelease = () => buildReleaseFile({ version: SHADE_VERSION, ...paths })
  const deps: Omit<UpdatePreviewDeps, 'plan'> = {
    ownRelease,
    read: path => readFile(path, 'utf8'),
    write: (path, text) => writeFile(path, text, 'utf8'),
    out: line => console.log(line)
  }
  const opened: { db?: Database } = {}
  try {
    return await runUpdatePreview(argv, {
      ...deps,
      plan: async (file) => {
        const url = readDatabaseUrl()
        if (!url) throw new Error('DATABASE_URL is not set (see .env.example)')
        const db = opened.db = createDb(url, { max: 1 })
        // The version the instance runs: its last recorded upgrade (this console may be the new image's), else this image's.
        const [last] = await listUpgrades(db, { limit: 1 })
        return planUpdate({ db }, file, last?.shadeTo ?? SHADE_VERSION)
      }
    })
  } finally {
    await opened.db?.$client.end()
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).then(code => process.exit(code), (error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
