// The template sites in starters/ (Desk copies one into a new site) built by SHADE's own checks, so a starter never
// drifts from the packages it shows:
//
//   pnpm test:starters [<starter>…]   → every starter, or those named (astro, content-site, next, nuxt, sveltekit)
//
// Each starter's `typecheck` and its own `test`, when it has them, then its `build`. A starter reads SHADE per request, so its build needs
// no running SHADE: only stand-in values for the variables a build reads.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

/** The stand-in values a build reads: SHADE's address and a token (never asked), and the site's own address. */
export const BUILD_ENV = { SHADE_API_URL: 'http://localhost:3000', SHADE_API_TOKEN: 'starter-check', SITE_URL: 'http://localhost:4321' }

/** Each starter's folder name and package name, by folder name. */
export function starters(repo = root) {
  const folder = join(repo, 'starters')
  if (!existsSync(folder)) return []
  return readdirSync(folder, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && existsSync(join(folder, entry.name, 'package.json')))
    .map(entry => ({ name: entry.name, manifest: JSON.parse(readFileSync(join(folder, entry.name, 'package.json'), 'utf8')) }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** pnpm's commands for a starter: its typecheck and its tests when it has them, then its build. */
export function commandsOf(manifest) {
  if (!manifest.scripts?.build) throw new Error(`${manifest.name} has no build script`)
  return [...['typecheck', 'test'].filter(script => manifest.scripts[script]).map(script => ['--filter', manifest.name, script]), ['--filter', manifest.name, 'build']]
}

/** Runs pnpm: the one running this script, else the one on the path. */
function pnpm(args, options) {
  const execPath = process.env.npm_execpath
  if (execPath && /pnpm/i.test(execPath)) {
    return /\.[cm]?js$/.test(execPath) ? spawnSync(process.execPath, [execPath, ...args], options) : spawnSync(execPath, args, options)
  }
  return spawnSync('pnpm', args, { ...options, shell: process.platform === 'win32' })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const wanted = process.argv.slice(2)
  const all = starters()
  const unknown = wanted.filter(name => !all.some(starter => starter.name === name))
  if (unknown.length) {
    console.error(`No starter ${unknown.join(', ')}: give ${all.map(starter => starter.name).join(', ')}`)
    process.exitCode = 1
  } else {
    for (const { name, manifest } of all.filter(starter => !wanted.length || wanted.includes(starter.name))) {
      console.info(`starters/${name}`)
      const failed = commandsOf(manifest).find(command => (pnpm(command, { cwd: root, stdio: 'inherit', env: { ...process.env, ...BUILD_ENV } }).status ?? 1) !== 0)
      if (failed) {
        process.exitCode = 1
        break
      }
    }
  }
}
