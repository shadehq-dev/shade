import * as z from 'zod'
import { Actor, Via } from '../actor.ts'
import type { ServiceContext } from '../context.ts'
import type { DataContext } from '../data/module-data.ts'
import { log } from '../log.ts'
import { defineEvent } from './catalog.ts'
import { emitImmediate } from './emit.ts'

/*
 * Refusals on the bus (decision 0018 point 6, RS4d): a refusal is an immediate-only event outside any transaction,
 * `kernel.refusal.recorded`, emitted by the kernel's `recordRefusal` — the one recorder. It is never written to `events`,
 * never durable, never heard by a module or a webhook, never part of a chain. Core's immediate subscribers record it:
 * the audit module writes the entry (one for the first refusal of a subject in its window, on the counters port), the
 * errors module keeps the hour's exact count of permission and plugin refusals for the alert rules. Recording never
 * throws and never changes the answer: a subscriber that fails is logged.
 */

/** The refusal: an immediate-only, core-only event on the bus, heard by core's subscribers as it is emitted. */
export const REFUSAL_RECORDED = 'kernel.refusal.recorded'

/** One refusal's data on the bus: what was refused, for whom, in what window, and the audit entry's fields. */
const RefusalRecordData = z.strictObject({
  /** What refused, and the window marker's namespace (`rate-limit`, `webhook`, `sign-in`, `permission`, `package`, `plugin-<name>`). */
  kind: z.string(),
  /** Whose refusals within a window make one entry: a client on a route (a keyed hash, never an address), a route. */
  subject: z.string(),
  /** Why, when the refusal knows (a webhook's `stale`, `bad-signature`): kept in the entry's `meta` as `reason`. */
  reason: z.string().optional(),
  /**
   * One entry per subject in this window: a fixed window of its own, with no carry-over, so an attack that goes on is
   * recorded again in each window. Null: every refusal is an entry (failed sign-ins, which the alert rule counts).
   */
  windowMs: z.number().int().positive().nullable(),
  /** The audit entry's action (`protection.rate-limited`, `team.login-failed`, `refusal.permission`). */
  action: z.string(),
  targetType: z.string(),
  targetId: z.string().nullish(),
  summary: z.string(),
  meta: z.record(z.string(), z.unknown()).nullish(),
  /** Through which channel the refused request came. */
  via: Via,
  /** Who was refused, when known (a team member's wrong password on their account page); nobody by default. */
  actor: Actor.nullish()
})

/** One refusal to record (decision 0018 point 6): the event's data of `kernel.refusal.recorded`. */
export type RefusalRecord = z.infer<typeof RefusalRecordData>

declare module './shared/events.ts' {
  interface EventPayloads {
    /** What was refused, for whom, in what window, and the audit entry's fields. */
    'kernel.refusal.recorded': RefusalRecord
  }
}

defineEvent({
  name: REFUSAL_RECORDED,
  source: 'kernel',
  description: 'A refusal was recorded: heard immediately by core alone, never stored, durable, webhooked or chained',
  immediateOnly: true,
  coreOnly: true,
  data: RefusalRecordData
})

/**
 * What recording a refusal needs of a context: its database, which the subscribers write with, and whatever of the
 * channel, logger, counters port and request id the caller has. A bare `{ db }` records through `api`; when the
 * caller's context has an actor, the event carries it as its `causedBy`.
 */
export type RefusalContext = DataContext & Partial<Pick<ServiceContext, 'via' | 'log' | 'counters' | 'requestId' | 'plugin'>>

/**
 * Records a refusal on the bus (decision 0018 point 6): emits `kernel.refusal.recorded` immediately, outside any
 * transaction, and core's immediate subscribers record it — the audit entry for the first refusal of the subject in
 * its window, the hour's exact count for a permission or a module refusal. Never throws and never changes the answer:
 * the refusal stands when it cannot be recorded, and the kernel's log says why. Returns whether the refusal was
 * emitted on the bus.
 */
export async function recordRefusal(ctx: RefusalContext, refusal: RefusalRecord, now = Date.now()): Promise<boolean> {
  try {
    // emitImmediate reads only the context's actor, request id and logger; its subscribers read the database and
    // the counters port, which the caller's context carries.
    await emitImmediate(ctx as ServiceContext, REFUSAL_RECORDED, { type: refusal.targetType, id: refusal.targetId ?? refusal.subject }, refusal, new Date(now))
    return true
  } catch (error) {
    log.error(`could not record a ${refusal.kind} refusal`, { error })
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
 * A trusted module's refusal recorded like core's (decision 0018 point 6; experimental): one audit entry for the
 * first refusal of its subject in the window, never thrown, never changing the answer. The entry is the module's:
 * its own action, its name as the target. Its alert rule (the manifest part `alerts`) counts these entries.
 */
export async function recordModuleRefusal(ctx: ServiceContext, refusal: ModuleRefusal, now = Date.now()): Promise<boolean> {
  const plugin = ctx.plugin
  if (!plugin) throw new Error('recordModuleRefusal records a module\'s refusal: call it with the context SHADE gave the module\'s code')
  if (!refusal.action.startsWith(`${plugin}.`)) throw new Error(`A module's refusal is its own audit action: "${refusal.action}" does not start with "${plugin}."`)
  if (!Number.isSafeInteger(refusal.windowMs) || refusal.windowMs < 60_000) throw new Error('A module\'s refusal window is a whole number of milliseconds, at least a minute')
  return recordRefusal(ctx, {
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
