// The admin and the API the browser tests run against, built only when needed:
//
//   node scripts/e2e-build.mjs   → builds the admin, then the API, each unless nothing it is built from changed
//
// `pnpm test:e2e` and `pnpm test:e2e:affected` run it before the specs, and CI's browser test jobs after taking the
// build job's output. After a build it records, next to the output (`e2e-build.json`), a hash of every file the build
// may read (the sources, committed or not, the lockfile, the installed packages' lockfile and Node's version) and a
// hash of the output itself. The next run builds again unless both still match. A wrong skip is worse than a slow
// build: it builds whenever it can't tell (no record, no git, an output changed since, by hand or otherwise).
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

/** The record's name, in the output's folder. */
const RECORD = 'e2e-build.json'

/**
 * What no build reads (paths from the repository's root): docs, the browser tests, every package's tests, Markdown, CI,
 * the deploy files and the repository's own scripts (the apps' build scripts are in `apps/<app>/scripts/`).
 */
const NOT_READ = [/^docs\//, /^e2e\//, /(^|\/)test\//, /\.md$/, /^\.github\//, /^deploy\//, /^scripts\//]

/** The builds: where each one's output and record are, what it leaves out of its inputs, and how to run it. */
export const BUILDS = {
  admin: {
    label: 'the admin',
    // `nuxt generate` empties `.output`: a build by hand takes the record with it.
    record: 'apps/admin/.output',
    output: 'apps/admin/.output/public',
    // The admin never reads the API's own code.
    skip: [/^apps\/api\//],
    run: (checkout) => {
      const nuxt = createRequire(join(checkout, 'apps/admin/package.json')).resolve('nuxt/package.json')
      const bin = join(dirname(nuxt), JSON.parse(readFileSync(nuxt, 'utf8')).bin.nuxt)
      return spawnSync(process.execPath, [bin, 'generate'], { cwd: join(checkout, 'apps/admin'), stdio: 'inherit' })
    }
  },
  api: {
    label: 'the API',
    record: 'apps/api/dist',
    output: 'apps/api/dist',
    // The API's build lists the admin's packages' licences too (apps/api/scripts/build.mjs): it reads all of it.
    skip: [],
    run: checkout => spawnSync(process.execPath, ['scripts/build.mjs'], { cwd: join(checkout, 'apps/api'), stdio: 'inherit' })
  }
}

function git(checkout, args) {
  const run = spawnSync('git', args, { cwd: checkout, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (run.status !== 0) throw new Error(`git ${args.join(' ')} failed in ${checkout}: ${run.stderr || run.error}`)
  return run.stdout.split('\n').map(line => line.trim()).filter(Boolean)
}

/** The files build `name` may read: the checkout's files, committed or not (not ignored ones), sorted. */
export function buildInputs(checkout, name) {
  const { skip } = BUILDS[name]
  const files = git(checkout, ['ls-files', '--cached', '--others', '--exclude-standard'])
  return [...new Set(files)].filter(file => !NOT_READ.some(pattern => pattern.test(file)) && !skip.some(pattern => pattern.test(file))).sort()
}

/** The lockfile of the installed packages (`node_modules/.pnpm/lock.yaml`), in the checkout or a folder above it. */
function installedLockfile(checkout) {
  for (let dir = resolve(checkout); ; dir = dirname(dir)) {
    const file = join(dir, 'node_modules', '.pnpm', 'lock.yaml')
    if (existsSync(file)) return file
    if (dirname(dir) === dir) return undefined
  }
}

/** A hash of what build `name` may read: its input files' paths and content, the installed packages and Node's version. */
export function inputHash(checkout, name) {
  const hash = createHash('sha256').update(`node ${process.version}\n`)
  const lockfile = installedLockfile(checkout)
  hash.update(lockfile ? readFileSync(lockfile) : 'no installed lockfile').update('\n')
  for (const file of buildInputs(checkout, name)) {
    const path = join(checkout, file)
    // A deleted file that git still lists counts as deleted.
    hash.update(`${file}\n`).update(existsSync(path) ? readFileSync(path) : '<deleted>').update('\n')
  }
  return hash.digest('hex')
}

/** A hash of every file in `dir` (but the record): undefined when there is none. */
function outputHash(dir) {
  if (!existsSync(dir)) return undefined
  const hash = createHash('sha256')
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name !== RECORD)
    .map(entry => relative(dir, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .sort()
  if (!files.length) return undefined
  for (const file of files) hash.update(`${file}\n`).update(readFileSync(join(dir, file))).update('\n')
  return hash.digest('hex')
}

const recordFile = (checkout, name) => join(checkout, BUILDS[name].record, RECORD)

/** Whether build `name` must run, and why. */
export function buildState(checkout, name) {
  const output = outputHash(join(checkout, BUILDS[name].output))
  if (output === undefined) return { build: true, reason: 'not built yet' }
  let inputs
  try {
    inputs = inputHash(checkout, name)
  } catch (error) {
    return { build: true, reason: `what it is built from can't be listed without git: ${error instanceof Error ? error.message : error}` }
  }
  if (!existsSync(recordFile(checkout, name))) return { build: true, reason: 'built, but not by this script: what it was built from is unknown' }
  let record
  try {
    record = JSON.parse(readFileSync(recordFile(checkout, name), 'utf8'))
  } catch {
    return { build: true, reason: `its record (${RECORD}) can't be read` }
  }
  if (record.output !== output) return { build: true, reason: 'its output changed since the last build' }
  if (record.inputs !== inputs) return { build: true, reason: 'what it is built from changed since the last build' }
  return { build: false, reason: 'nothing it is built from changed since the last build' }
}

/** Records build `name`'s output after it was built, with the hash of its inputs taken before it started. */
export function recordBuild(checkout, name, inputs = inputHash(checkout, name)) {
  const output = outputHash(join(checkout, BUILDS[name].output))
  if (output === undefined) throw new Error(`${BUILDS[name].label} has no output in ${BUILDS[name].output}`)
  writeFileSync(recordFile(checkout, name), `${JSON.stringify({ inputs, output }, null, 2)}\n`)
}

/** Builds the admin, then the API, each when needed (see the top of this file). Throws when a build fails. */
export function buildForE2e(checkout = root) {
  for (const name of ['admin', 'api']) {
    const { build, reason } = buildState(checkout, name)
    const { label } = BUILDS[name]
    if (!build) {
      console.info(`[e2e] not building ${label}: ${reason}`)
      continue
    }
    console.info(`[e2e] building ${label}: ${reason}`)
    // A build that fails halfway leaves no record, so the next run builds again. The inputs are hashed first: a file
    // changed while it builds makes the next run build again. Without git there is nothing to record.
    rmSync(recordFile(checkout, name), { force: true })
    let inputs
    try {
      inputs = inputHash(checkout, name)
    } catch {
      inputs = undefined
    }
    const run = BUILDS[name].run(checkout)
    if (run.status !== 0) throw new Error(`${label} did not build${run.error ? `: ${run.error.message}` : ''}`)
    if (inputs !== undefined) recordBuild(checkout, name, inputs)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    buildForE2e()
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
