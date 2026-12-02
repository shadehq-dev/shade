/**
 * The queue's jobs (decision 0013 point 15), for an operator or Shade Desk's queue page, read from the outbox in
 * Postgres: per queue the jobs waiting, in flight, failed, finished and cancelled in the last days, the newest not
 * finished and the newest that failed. A job's data is never printed: it may hold a person's details, and a finished
 * job keeps none.
 *
 * Usage (from the repository root or apps/api; in the production container: `node console/queue.mjs`):
 *   queue [--days <1–30>] [--limit <1–500>] [--json]
 *   queue --run-again <job id> [--json]
 *   queue --cancel <job id> [--json]
 *
 * The report: one line per queue, per job not finished and per failed job, or with `--json` one object on stdout:
 * `{ since, queues: [{ queue, waiting, inFlight, failed, finished, cancelled }], pending: [{ id, queue, createdAt,
 * runAt, sentAt }], failed: [{ id, queue, attempts, error, failedAt, runAgain }] }`. `--days` (7 by default, the
 * outbox's retention) is how far back finished jobs count; `--limit` (50) caps the jobs listed, each list on its own.
 *
 * `--run-again`: a failed job whose `runAgain` is true delivers an event, and is sent again to its subscriber, as the
 * admin's Errors page does (audited as the console's). Any other job's work cannot be repeated: its data is gone.
 *
 * `--cancel`: takes back a job not finished, waiting or in flight (one in flight is skipped at its next try, though a
 * try running now still ends). It is kept as `cancelled`, without its data, and audited as the console's.
 *
 * With `--run-again` or `--cancel` and `--json`: `{ ok: true, id }`, or `{ ok: false, message }`.
 *
 * Errors are printed as the jobs recorded them, with any of this environment's secrets replaced by `***`. The log goes
 * to stderr.
 *
 * Exit code: 0 reported, sent again or cancelled, 1 the job cannot run again or be cancelled, or the usage was wrong.
 */
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createDb } from '@shadestack/core/db'
import { cancelQueuedJob, configureLog, isShadeError, readQueueReport, resendFailedEventDelivery, type QueueReport } from '@shadestack/core/services'
import { loadConfig } from '../config.ts'
import { loadEnvFiles } from '../env-file.ts'
import { createRedisPorts } from '../redis/driver.ts'
import { consoleContext } from './context.ts'
import { loadConsolePlugins } from './plugins.ts'
import { hideSecrets, secretsOf } from './secrets.ts'

const USAGE = 'usage: queue [--days <1-30>] [--limit <1-500>] [--json] | queue --run-again <job id> [--json] | queue --cancel <job id> [--json]'
const DAY_MS = 86_400_000

export interface QueueDeps {
  report: (options: { since: Date, limit: number }) => Promise<QueueReport>
  /** Sends a failed event delivery again; throws a ShadeError when it cannot. */
  runAgain: (id: string) => Promise<void>
  /** Takes back a job not finished; throws a ShadeError when it cannot. */
  cancel: (id: string) => Promise<void>
  now: () => Date
  /** The values no line may show. */
  secrets: readonly string[]
  out: (line: string) => void
  err: (line: string) => void
}

const whole = (value: string | undefined, fallback: number, min: number, max: number): number | null => {
  if (value === undefined) return fallback
  const number = Number(value)
  return Number.isInteger(number) && number >= min && number <= max ? number : null
}

/** Runs the command with its parts given (the tests give their own); returns the exit code. */
export async function runQueue(argv: string[], deps: QueueDeps): Promise<number> {
  let values
  try {
    ({ values } = parseArgs({ args: argv, options: { 'json': { type: 'boolean', default: false }, 'days': { type: 'string' }, 'limit': { type: 'string' }, 'run-again': { type: 'string' }, 'cancel': { type: 'string' } }, strict: true, allowPositionals: false }))
  } catch (error) {
    deps.err(`${(error as Error).message}\n${USAGE}`)
    return 1
  }
  const out = (line: string) => deps.out(hideSecrets(line, deps.secrets))
  const runAgain = values['run-again']
  const cancel = values.cancel
  if (runAgain !== undefined || cancel !== undefined) {
    if (values.days !== undefined || values.limit !== undefined || (runAgain !== undefined && cancel !== undefined)) {
      deps.err(USAGE)
      return 1
    }
    const id = (runAgain ?? cancel)!
    try {
      if (runAgain !== undefined) await deps.runAgain(id)
      else await deps.cancel(id)
    } catch (error) {
      if (!isShadeError(error)) throw error
      const message = runAgain !== undefined
        ? `${error.message}. Only a failed job whose runAgain is true (an event's delivery) can run again: any other job keeps no data once it finished.`
        : `${error.message}.`
      if (values.json) out(JSON.stringify({ ok: false, message }))
      else deps.err(hideSecrets(message, deps.secrets))
      return 1
    }
    if (values.json) out(JSON.stringify({ ok: true, id }))
    else out(runAgain !== undefined ? `Job ${id} is queued again.` : `Job ${id} is cancelled.`)
    return 0
  }
  const days = whole(values.days, 7, 1, 30)
  const limit = whole(values.limit, 50, 1, 500)
  if (days === null || limit === null) {
    deps.err(USAGE)
    return 1
  }
  const report = await deps.report({ since: new Date(deps.now().getTime() - days * DAY_MS), limit })
  if (values.json) {
    out(JSON.stringify(report))
    return 0
  }
  if (!report.queues.length) out(`No jobs since ${report.since}.`)
  for (const each of report.queues) out(`${each.queue}: ${each.waiting} waiting, ${each.inFlight} in flight, ${each.failed} failed, ${each.finished} finished, ${each.cancelled} cancelled`)
  for (const job of report.pending) out(job.sentAt ? `in flight ${job.id} ${job.queue} since ${job.sentAt}` : `waiting  ${job.id} ${job.queue} until ${job.runAt}`)
  for (const job of report.failed) out(`failed   ${job.id} ${job.queue} at ${job.failedAt} after ${job.attempts} tries${job.runAgain ? ' (can run again)' : ''}: ${job.error ?? 'no error recorded'}`)
  return 0
}

async function main(argv: string[]): Promise<number> {
  loadEnvFiles()
  // Loading the plugins logs; stdout holds the report only.
  configureLog({ write: line => process.stderr.write(`${line}\n`) })
  const config = loadConfig()
  const db = createDb(config.DATABASE_URL, { max: 1 })
  // Only to tell the worker at once: without Redis its relay finds the job within a minute anyway.
  const redis = createRedisPorts(config.REDIS_URL, { name: 'shade-queue', onError: () => {} })
  const ctx = consoleContext(db, 'queue', undefined, { messages: redis.ports.messages })
  try {
    return await runQueue(argv, {
      report: options => readQueueReport(ctx, options),
      runAgain: async (id) => {
        // A plugin's subscriber's queue is known once its plugin is loaded.
        await loadConsolePlugins(config, db)
        await resendFailedEventDelivery(ctx, id)
      },
      cancel: id => cancelQueuedJob(ctx, id),
      now: () => new Date(),
      secrets: secretsOf(process.env),
      out: line => console.log(line),
      err: line => console.error(line)
    })
  } finally {
    await redis.close()
    await db.$client.end()
  }
}

// Run only when executed directly (the source or the bundled console/queue.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => process.exit(code), (error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
