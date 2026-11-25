import type { SpawnSyncOptions, SpawnSyncReturns } from 'node:child_process'

/** The command that runs pnpm with `args` (pnpm.mjs). */
export function pnpmCommand(args: string[]): { command: string, args: string[], shell?: boolean }
/** Runs pnpm with `args` and spawn's `options`. */
export function pnpm(args: string[], options?: SpawnSyncOptions): SpawnSyncReturns<string | Buffer>
