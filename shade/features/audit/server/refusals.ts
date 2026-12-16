import type { Actor, Via } from '../../../kernel/actor.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { log } from '../../../kernel/log.ts'
import type { Counters } from '../../../kernel/ports.ts'
import { recordAuditAlone, type AuditInput } from '../../../kernel/events/index.ts'
import { db } from './data.ts'

/*
 * Refusals as audit entries (plan F2, decision 0018 point 6): a refused rate limit, a refused webhook call, a failed
 * sign-in. One place for what the three did each in their own way: one entry for the first refusal of a subject in a
 * window, so a flood is one entry, and a refusal that stands when it cannot be recorded.
 */

/** One refusal to record. */
export interface RefusalRecord extends AuditInput {
  /** What refused, and the window marker's namespace (`rate-limit`, `webhook`). */
  kind: string
  /** Whose refusals within a window make one entry: a client on a route (a keyed hash, never an address), a route. */
  subject: string
  /** Why, when the refusal knows (a webhook's `stale`, `bad-signature`): kept in the entry's `meta` as `reason`. */
  reason?: string
  /** Through which channel the refused request came. */
  via: Via
  /** Who was refused, when known (a team member's wrong password on their account page); nobody by default. */
  actor?: Actor | null
  /**
   * One entry per subject in this window: a fixed window of its own, with no carry-over, so an attack that goes on is
   * recorded again in each window. Null: every refusal is an entry (failed sign-ins, which the alert rule counts).
   */
  windowMs: number | null
}

/**
 * Where a refusal is recorded: the database, the counters for the window's marker, and who reports a failure. No
 * actor: recording checks nothing, it writes down what the caller already refused.
 */
export interface RefusalRecorder {
  db: DbOrTx
  counters?: Counters
  /** Told why a refusal could not be recorded (the API's error log); the kernel's log without it. */
  report?: (error: unknown) => void
}

/**
 * Records a refusal in the audit log (`refusal.action`), the first of its subject in its window only. Never throws and
 * never changes the answer: the refusal stands when it cannot be recorded (Redis or the database down), and `report`
 * says why. Returns whether an entry was written.
 */
export async function recordRefusal(on: RefusalRecorder, refusal: RefusalRecord, now = Date.now()): Promise<boolean> {
  const { kind, subject, reason, windowMs, meta, via, actor, ...entry } = refusal
  try {
    if (windowMs !== null) {
      if (!on.counters) throw new Error(`Recording a ${kind} refusal once per window needs the counters`)
      const window = Math.floor(now / windowMs)
      const marker = await on.counters.hit(`refusal:${kind}:${subject}:${window}`, { limit: 1, windowMs })
      if (!marker.allowed) return false
    }
    const kept = reason === undefined ? meta : { ...meta, reason }
    await recordAuditAlone(on, { actor: actor ?? null, via }, { ...entry, ...(kept ? { meta: kept } : {}) })
    return true
  } catch (error) {
    if (on.report) on.report(error)
    else log.error(`could not record a ${kind} refusal`, { error })
    return false
  }
}

/** A module's refusal (`recordModuleRefusal`): its own audit action and what the window counts. */
export interface ModuleRefusal {
  /** The module's own audit action: `<module>.<what>` (`payments.webhook-refused`). */
  action: string
  /** Whose refusals within a window make one entry: a route, a provider (never an address or a secret). */
  subject: string
  /** One line for the audit log, without personal data. */
  summary: string
  /** Why, when known: kept in the entry's `meta` as `reason`. */
  reason?: string
  /** One entry per subject in this window, at least a minute. */
  windowMs: number
}

/**
 * A trusted module's refusal recorded like core's (plan F2; experimental): one audit entry for the first refusal of
 * its subject in the window, never thrown, never changing the answer. The entry is the module's: its own action, its
 * name as the target. Its alert rule (the manifest part `alerts`) counts these entries.
 */
export async function recordModuleRefusal(ctx: ServiceContext, refusal: ModuleRefusal, now = Date.now()): Promise<boolean> {
  const plugin = ctx.plugin
  if (!plugin) throw new Error('recordModuleRefusal records a plugin\'s refusal: call it with the context SHADE gave the plugin\'s code')
  if (!refusal.action.startsWith(`${plugin}.`)) throw new Error(`A plugin's refusal is its own audit action: "${refusal.action}" does not start with "${plugin}."`)
  if (!Number.isSafeInteger(refusal.windowMs) || refusal.windowMs < 60_000) throw new Error('A plugin\'s refusal window is a whole number of milliseconds, at least a minute')
  return recordRefusal({ db: db(ctx), ...(ctx.counters ? { counters: ctx.counters } : {}) }, {
    kind: `plugin-${plugin}`,
    subject: `${refusal.action}:${refusal.subject}`,
    action: refusal.action,
    targetType: 'package',
    targetId: plugin,
    summary: refusal.summary,
    ...(refusal.reason ? { reason: refusal.reason } : {}),
    via: ctx.via,
    windowMs: refusal.windowMs
  }, now)
}
