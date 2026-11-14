// Runs a check under the machine's lock (scripts/e2e-lock.mjs), so `pnpm lint`, `pnpm typecheck`, `pnpm test` and
// `pnpm test:affected` never run while another checkout's checks or browser tests do: two at once share the machine's
// cores, and time limits then fail what is fine. `node scripts/locked.mjs <command line>` (one argument, run as it is,
// `&&` and all) or `node scripts/locked.mjs <program> <arguments…>` (pnpm's extra arguments land here, quoted again).
// The commands it runs learn that the lock is held (LOCK_HELD), so one run never waits for itself.
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { acquireE2eLock, heldByParent, LOCK_HELD } from './e2e-lock.mjs'

/** An argument as a shell reads it back: as it is when plain, else in double quotes. */
export function quote(argument) {
  return /^[\w@%+=:,./\\-]+$/.test(argument) ? argument : `"${argument.replaceAll('"', '\\"')}"`
}

/** The command line `argv` stands for: one argument is a command line already, several are a program and its arguments. */
export function commandLine(argv) {
  return argv.length === 1 ? argv[0] : argv.map(quote).join(' ')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const command = commandLine(process.argv.slice(2))
  if (!command) {
    console.error('Usage: node scripts/locked.mjs <command>')
    process.exit(2)
  }
  const parentHolds = heldByParent()
  const release = parentHolds
    ? () => {}
    : await acquireE2eLock({
        owner: { pid: process.pid, checkout: process.cwd(), startedAt: new Date().toISOString(), command },
        onWait: holder => console.info(`Waiting for the checks of process ${holder.pid} (${holder.command}) from ${holder.checkout}.`) })
  const child = spawn(command, { stdio: 'inherit', shell: true, env: { ...process.env, [LOCK_HELD]: parentHolds ? process.env[LOCK_HELD] : String(process.pid) } })
  // Ctrl+C reaches the check too: it ends, then this lets go of the lock.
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
}
