// One check at a time on this machine: browser tests (`pnpm test:e2e`, `pnpm test:e2e:run`, `pnpm test:e2e:affected`,
// the plugins' `pnpm test:e2e` and the site's all run Playwright through e2e/run.ts, which takes this lock first) and
// `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm test:affected` (through scripts/locked.mjs). Test
// slots keep the runs' ports, databases and containers apart (scripts/test-slot.mjs), but not the machine: two runs at
// once share its cores, and the browser tests' time limits then fail tests that are fine. A run waits while another
// holds the lock, a lock whose process has ended is removed, and the lock file says who holds it.
import { randomBytes } from 'node:crypto'
import { linkSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** The machine's lock: in the temporary folder, so every checkout of this user on this machine finds the same one. */
export const E2E_LOCK = join(tmpdir(), 'shade-e2e.lock')

/**
 * Set for the commands a lock holder runs (scripts/locked.mjs) to its pid: `pnpm test:affected` runs `pnpm test`, and
 * the lock is not taken twice by one run.
 */
export const LOCK_HELD = 'SHADE_TEST_LOCK_HELD'

/** Whether a parent of this process holds the lock: LOCK_HELD names the pid written in it. */
export function heldByParent(env = process.env, file = E2E_LOCK) {
  const pid = Number(env[LOCK_HELD])
  return Number.isInteger(pid) && pid > 0 && ownerIn(file)?.owner?.pid === pid
}

/** How long a run waits for the lock at most: longer than the full suite takes. */
const MAX_WAIT_MS = 3 * 60 * 60 * 1000

/** Whether a process with this id runs. `kill(pid, 0)` only checks, on Windows too; EPERM: it runs as another user. */
export function isRunning(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

/** The lock's owner as written, or undefined when there is no lock or it cannot be read. */
function ownerIn(file) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
  try {
    const owner = JSON.parse(text)
    return Number.isInteger(owner?.pid) ? { owner, text } : { owner: undefined, text }
  } catch {
    return { owner: undefined, text }
  }
}

/** How to stop the holder's run: on Windows the whole process tree (Playwright's servers and browsers with it). */
const stopHint = pid => process.platform === 'win32' ? `taskkill /PID ${pid} /T /F` : `kill ${pid}`

/** The waiting message: who holds the lock, since when, and how to stop that run when it is a stray one. */
export function describeOwner(owner) {
  return `process ${owner.pid} (${owner.command}) from ${owner.checkout}, since ${owner.startedAt}; a stray run is stopped with \`${stopHint(owner.pid)}\``
}

/**
 * Takes the lock, waiting while a running process holds it (`onWait` hears each new holder once); a lock whose process
 * has ended, or that cannot be read, is removed. The lock file is written whole before it appears (a link to a file
 * written first), so nobody reads half an owner. Gives back a release that removes the lock only while it is still
 * this owner's. Fails after `maxWaitMs`, naming the holder.
 */
export async function acquireE2eLock({ file = E2E_LOCK, owner, onWait = holder => console.info(`Waiting for the browser tests of ${describeOwner(holder)}.`), pollMs = 2000, maxWaitMs = MAX_WAIT_MS }) {
  const text = JSON.stringify(owner)
  const draft = `${file}.${process.pid}.${randomBytes(4).toString('hex')}`
  writeFileSync(draft, text)
  const until = Date.now() + maxWaitMs
  let heard
  try {
    for (;;) {
      try {
        linkSync(draft, file)
        break
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
      }
      const held = ownerIn(file)
      if (held === undefined) continue
      if (!held.owner || !isRunning(held.owner.pid)) {
        // Only the stale lock just read: if another run replaced it meanwhile, that one stays.
        if (ownerIn(file)?.text === held.text) rmSync(file, { force: true })
        continue
      }
      if (held.text !== heard) {
        heard = held.text
        onWait(held.owner)
      }
      if (Date.now() >= until) throw new Error(`The browser tests' lock (${file}) is still held by ${describeOwner(held.owner)}`)
      await new Promise(resolve => setTimeout(resolve, pollMs))
    }
  } finally {
    rmSync(draft, { force: true })
  }
  return () => {
    if (ownerIn(file)?.text === text) rmSync(file, { force: true })
  }
}
