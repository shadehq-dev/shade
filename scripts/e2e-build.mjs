// The admin and the API the browser tests run against, built only when needed:
//
//   node scripts/e2e-build.mjs   → builds the admin, then the API, each unless nothing it is built from changed
//
// `pnpm test:e2e` and `pnpm test:e2e:affected` run it before the specs, and CI's browser test jobs after taking the
// build job's output. After a build it records, next to the output (`e2e-build.json`), a hash of everything the build
// may read (`inputHash`: the sources, committed or not, the lockfile, the installed packages' lockfile, the admin's
// `.env`, the environment variables a build reads, and Node's version and platform) and a hash of the output itself.
// The next run builds again unless both still match. A build is also kept in the machine's cache (`CACHE`, by that
// input hash), so another checkout (a fresh worktree) with the same inputs copies it instead of building. A wrong skip
// is worse than a slow build: it builds whenever it can't tell (no record, no git, an output changed since, by hand or
// otherwise, a cached copy that is not what was kept).
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

/** The record's name, in the output's folder. */
const RECORD = 'e2e-build.json'

/** Where this machine keeps builds for every checkout: a folder per build and input hash (`api-<hash>`). */
export const CACHE = join(tmpdir(), 'shade-e2e-builds')

/** How many builds of each app the cache keeps (the API's is about 100 MB): the ones used last. */
const KEEP = 3

/**
 * The environment variables a build reads besides its files: Nuxt's, Nitro's and Vite's own (`NUXT_*`, `NITRO_*`,
 * `VITE_*`), `NODE_ENV`, and `SHADE_DEV_PLUGINS` (the admin's modules module).
 */
const BUILD_ENV = /^(NUXT_|NITRO_|VITE_)|^(NODE_ENV|SHADE_DEV_PLUGINS)$/

/** Files a build reads that git ignores: the admin's `.env`, which Nuxt loads when it builds. */
const IGNORED_INPUTS = { admin: ['apps/admin/.env'], api: ['apps/admin/.env'] }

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
      // The e2e build also carries the component gallery (apps/admin/modules/shade-gallery.ts); a production build never does.
      return spawnSync(process.execPath, [bin, 'generate'], { cwd: join(checkout, 'apps/admin'), stdio: 'inherit', env: { ...process.env, SHADE_ADMIN_GALLERY: '1' } })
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

/** The variables of `env` a build reads (`BUILD_ENV`), as `NAME=value`, sorted. */
export function buildEnv(env = process.env) {
  return Object.keys(env).filter(key => BUILD_ENV.test(key)).sort().map(key => `${key}=${env[key]}`)
}

/**
 * A hash of what build `name` may read: Node's version and platform, the build's environment variables (`env`), the
 * installed packages, the ignored files it reads and its input files' paths and content.
 */
export function inputHash(checkout, name, env = process.env) {
  const hash = createHash('sha256').update(`node ${process.version} ${process.platform} ${process.arch}\n`)
  hash.update(`${buildEnv(env).join('\n')}\n`)
  const lockfile = installedLockfile(checkout)
  hash.update(lockfile ? readFileSync(lockfile) : 'no installed lockfile').update('\n')
  for (const file of [...IGNORED_INPUTS[name], ...buildInputs(checkout, name)]) {
    const path = join(checkout, file)
    // A deleted file that git still lists counts as deleted, as does an ignored input that is not there.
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

const cacheEntry = (cache, name, inputs) => join(cache, `${name}-${inputs}`)

/**
 * Copies build `name` from the cache into `checkout` when the cache holds one built from `inputs`, and records it.
 * False when it holds none, or one whose files are not what was kept (removed, so it is built again).
 */
export function restoreBuild(checkout, name, inputs, cache = CACHE) {
  const entry = cacheEntry(cache, name, inputs)
  let kept
  try {
    kept = JSON.parse(readFileSync(join(entry, RECORD), 'utf8'))
  } catch {
    return false
  }
  const target = join(checkout, BUILDS[name].record)
  rmSync(target, { recursive: true, force: true })
  cpSync(join(entry, 'files'), target, { recursive: true })
  if (kept.inputs !== inputs || outputHash(join(checkout, BUILDS[name].output)) !== kept.output) {
    rmSync(target, { recursive: true, force: true })
    rmSync(entry, { recursive: true, force: true })
    return false
  }
  recordBuild(checkout, name, inputs)
  // Used now: the last to be dropped.
  const now = new Date()
  utimesSync(entry, now, now)
  return true
}

/**
 * Keeps build `name` of `checkout`, built from `inputs`, in the cache for other checkouts, then drops all but the
 * `KEEP` builds of that app used last. Written beside its place and moved there in one step, so a checkout never
 * copies half of one; when another checkout kept the same build first, that one stays.
 */
export function saveBuild(checkout, name, inputs, cache = CACHE) {
  const entry = cacheEntry(cache, name, inputs)
  if (!existsSync(entry)) {
    const partial = `${entry}.partial-${process.pid}`
    rmSync(partial, { recursive: true, force: true })
    mkdirSync(partial, { recursive: true })
    const from = join(checkout, BUILDS[name].record)
    cpSync(from, join(partial, 'files'), { recursive: true, filter: source => resolve(source) !== resolve(from, RECORD) })
    writeFileSync(join(partial, RECORD), `${JSON.stringify({ inputs, output: outputHash(join(checkout, BUILDS[name].output)) }, null, 2)}\n`)
    try {
      renameSync(partial, entry)
    } catch {
      rmSync(partial, { recursive: true, force: true })
    }
  }
  const builds = readdirSync(cache)
    .filter(folder => new RegExp(`^${name}-[0-9a-f]{64}$`).test(folder))
    .map(folder => ({ folder, used: statSync(join(cache, folder)).mtimeMs }))
    .sort((a, b) => b.used - a.used)
  for (const { folder } of builds.slice(KEEP)) rmSync(join(cache, folder), { recursive: true, force: true })
}

/**
 * Builds the admin, then the API, each when needed (see the top of this file), copying a build from the cache when it
 * holds one from the same inputs. Throws when a build fails. `run` builds one (the real builds unless a test gives it).
 */
export function buildForE2e(checkout = root, { cache = CACHE, run = name => BUILDS[name].run(checkout) } = {}) {
  for (const name of ['admin', 'api']) {
    const { build, reason } = buildState(checkout, name)
    const { label } = BUILDS[name]
    if (!build) {
      console.info(`[e2e] not building ${label}: ${reason}`)
      continue
    }
    // A build that fails halfway leaves no record, so the next run builds again. The inputs are hashed first: a file
    // changed while it builds makes the next run build again. Without git there is nothing to record or reuse.
    rmSync(recordFile(checkout, name), { force: true })
    let inputs
    try {
      inputs = inputHash(checkout, name)
    } catch {
      inputs = undefined
    }
    if (inputs !== undefined && restoreBuild(checkout, name, inputs, cache)) {
      console.info(`[e2e] not building ${label}: copied the build of the same inputs from ${cache} (${reason})`)
      continue
    }
    console.info(`[e2e] building ${label}: ${reason}`)
    const result = run(name)
    if (result.status !== 0) throw new Error(`${label} did not build${result.error ? `: ${result.error.message}` : ''}`)
    if (inputs === undefined) continue
    recordBuild(checkout, name, inputs)
    saveBuild(checkout, name, inputs, cache)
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
