// Runs pnpm for the scripts: the pnpm that is running them (`pnpm test:affected` and the like: a script it runs with
// Node, or its own executable), else the one on the path. Each repository keeps its own copy of this file, held to the
// other's by a parity test.
import { spawnSync } from 'node:child_process'

/** The command that runs pnpm with `args`: `{ command, args, shell? }` (`shell` only where the path's pnpm needs one). */
export function pnpmCommand(args) {
  const execPath = process.env.npm_execpath
  if (execPath && /pnpm/i.test(execPath)) {
    return /\.[cm]?js$/.test(execPath) ? { command: process.execPath, args: [execPath, ...args] } : { command: execPath, args }
  }
  return { command: 'pnpm', args, shell: process.platform === 'win32' }
}

/** Runs pnpm with `args` and spawn's `options`; the result is spawnSync's. */
export function pnpm(args, options) {
  const { command, args: all, shell } = pnpmCommand(args)
  return spawnSync(command, all, shell === undefined ? options : { ...options, shell })
}
