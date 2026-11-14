/** Who holds the browser tests' lock (e2e-lock.mjs). */
export interface E2eLockOwner {
  pid: number
  /** The folder the run started in: its worktree. */
  checkout: string
  startedAt: string
  command: string
}
/** The machine's lock file. */
export const E2E_LOCK: string
/** Whether a process with this id runs (on Windows too). */
export function isRunning(pid: number): boolean
/** Who holds the lock, since when, and how to stop that run. */
export function describeOwner(owner: E2eLockOwner): string
/** Takes the lock, waiting while a running process holds it; gives back its release. */
export function acquireE2eLock(options: { file?: string, owner: E2eLockOwner, onWait?: (holder: E2eLockOwner) => void, pollMs?: number, maxWaitMs?: number }): Promise<() => void>
/** The variable that tells a lock holder's commands that the lock is held (scripts/locked.mjs). */
export const LOCK_HELD: string
/** Whether a parent of this process holds the lock. */
export function heldByParent(env?: Record<string, string | undefined>, file?: string): boolean
