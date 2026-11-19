// Runs Playwright (`node run.ts test …`, from a folder whose Playwright it uses) under the machine's browser tests lock
// (scripts/e2e-lock.mjs): the e2e package's `e2e` script, so `pnpm test:e2e`, `pnpm test:e2e:run` and
// `pnpm test:e2e:affected`, the plugins' `test:e2e` and `test:site`, and the site's `test:e2e`. The lock goes when
// Playwright ends, however it ends; a run stopped hard leaves a lock whose process has ended, which the next run removes.
// In CI, E2E_SHARD runs one shard of the specs (`--shard`, scripts/e2e-shard.mjs); arguments pass through to Playwright.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { buildForE2e } from '../scripts/e2e-build.mjs'
import { acquireE2eLock, heldByParent } from '../scripts/e2e-lock.mjs'
import { playwrightArgs } from '../scripts/e2e-shard.mjs'

// The admin and the API the specs run against are built first when their inputs changed (scripts/e2e-build.mjs, about
// a second when nothing did, or copied from the machine's cache), so a plugin's or the site's browser tests start in a
// fresh worktree too. Before the lock: a build needs no exclusive machine. In CI the build job's output is used as it is.
if (!process.env.CI) buildForE2e()
const args = playwrightArgs(process.argv.slice(2))
const playwright = createRequire(join(process.cwd(), 'package.json')).resolve('@playwright/test/cli')
// Under a check that holds the lock already (scripts/locked.mjs), it is not taken twice.
const release = heldByParent() ? () => {} : await acquireE2eLock({ owner: { pid: process.pid, checkout: process.cwd(), startedAt: new Date().toISOString(), command: `playwright ${args.join(' ')}` } })
const child = spawn(process.execPath, [playwright, ...args], { stdio: 'inherit' })
// Ctrl+C reaches Playwright too: it stops its servers and browsers, then this lets go of the lock.
process.on('SIGINT', () => {})
process.on('SIGTERM', () => child.kill('SIGTERM'))
child.on('error', (error) => {
  release()
  throw error
})
child.on('exit', (code, signal) => {
  release()
  process.exit(code ?? (signal ? 1 : 0))
})
