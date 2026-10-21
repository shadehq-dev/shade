import { describe, it } from 'vitest'

/*
 * The process supervisor (decision 0010 point 16; plugin platform design §4.4, §8), with fake threads and a fake clock.
 * Scaffold (Phase 3): the cases as `it.todo`, filled in with `supervisor.ts`.
 */

describe('ProcessSupervisor', () => {
  it.todo('starts a process and records starting, then running at its first heartbeat')
  it.todo('restarts a crashed process with exponential backoff and records backoff between starts')
  it.todo('resets the restart count after ten minutes of running')
  it.todo('marks a process failed after its maximum restarts and starts it no more until an admin restarts it')
  it.todo('stops gracefully: aborts the signal, waits the stop timeout, then terminates')
  it.todo('terminates a process whose heartbeat stops for 15 seconds, and counts it as a crash')
  it.todo('refuses to start a process beyond the worker\'s memory budget, with the reason as its status')
  it.todo('starts processes when their plugin is switched on and stops them when it is switched off or its capability is skipped')
  it.todo('records each status change in order')
})

describe('ProcessSupervisor: singleton processes (leases)', () => {
  it.todo('runs a singleton process on one worker only')
  it.todo('starts it on another worker once the first one\'s lease expires')
  it.todo('lets a new worker wait while the old one still holds the lease (blue-green), and take over when it releases')
  it.todo('stops a singleton at once when its lease is lost')
})
