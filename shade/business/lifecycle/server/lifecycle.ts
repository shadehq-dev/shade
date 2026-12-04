import { and, inArray, type SQL } from 'drizzle-orm'
import { PgTransaction, type PgColumn, type PgTable } from 'drizzle-orm/pg-core'
import { installedModuleDb, moduleOfContext, type ServiceContext } from '../../../kernel/context.ts'
import { conflict } from '../../../kernel/errors.ts'
import { recordAudit, type AuditInput } from '../../../features/audit/server/index.ts'
import { emit, type EventSubject } from '../../../features/events/server/index.ts'

/*
 * The lifecycle guard (decision 0002 point 21.10): an SDK helper, not a workflow engine. A module gives the table of
 * where each status may go; a change writes the new status only where the row is still in one of the statuses it may
 * come from (`where status in sources`), with its audit entry and its event in the same transaction, the shape the
 * deliveries keep (`kernel/deliveries.ts`). Two changes that race: the first wins, the second changes nothing and is
 * told (null). The table is the module's own, so the move runs as the module whose context it is given (`installedModuleDb`).
 */

/** A table whose rows have a `status`. */
export type LifecycleTable = PgTable & { status: PgColumn }

/** What a move writes besides the status, and what it records of itself. */
export interface LifecycleMove<Row> {
  /** Other columns to write with the status. */
  set?: Record<string, unknown>
  /** The audit entry, written only when the row moved. */
  audit?: AuditInput | ((row: Row) => AuditInput)
  /** The event, emitted only when the row moved: its name (the module's own, as `emits` declares it), subject and data. */
  event?: (row: Row) => Promise<{ name: string, subject: EventSubject, data: unknown }> | { name: string, subject: EventSubject, data: unknown }
}

export interface Lifecycle<S extends string, T extends LifecycleTable> {
  /** Where each status may go. */
  readonly transitions: Readonly<Record<S, readonly S[]>>
  /** Whether a row that is `from` may become `to`. */
  canMove: (from: S, to: S) => boolean
  /** The statuses a row may become `to` from. */
  sourcesOf: (to: S) => S[]
  /** CONFLICT when a row that is `from` may not become `to`. */
  assertMove: (from: S, to: S) => void
  /**
   * Moves the row `where` picks to `to`, only while its status is one `to` may come from, writing `set` with it, then
   * the audit entry and the event: all in the caller's transaction. The row as written, or null when it was not in a
   * source status (gone, or moved on by another change meanwhile): then nothing is written.
   */
  move: (ctx: ServiceContext, where: SQL | undefined, to: S, options?: LifecycleMove<T['$inferSelect']>) => Promise<T['$inferSelect'] | null>
}

/**
 * A lifecycle for `table`'s `status`: `transitions` names, for every status, the statuses it may become (an empty list
 * for a final one). Throws at once for a transition to a status the table does not list.
 */
export function defineLifecycle<S extends string, T extends LifecycleTable>(table: T, transitions: Readonly<Record<S, readonly S[]>>): Lifecycle<S, T> {
  const statuses = Object.keys(transitions) as S[]
  for (const [from, targets] of Object.entries(transitions) as [S, readonly S[]][]) {
    for (const to of targets) if (!statuses.includes(to)) throw new Error(`The lifecycle lets ${from} become ${to}, which is not one of its statuses`)
  }
  const canMove = (from: S, to: S) => (transitions[from] ?? []).includes(to)
  const sourcesOf = (to: S) => statuses.filter(from => canMove(from, to))
  return {
    transitions,
    canMove,
    sourcesOf,
    assertMove(from, to) {
      if (!canMove(from, to)) throw conflict({ key: 'lifecycle.errors.cannotMove', params: { from, to } }, `Something that is ${from} cannot become ${to}`)
    },
    async move(ctx, where, to, options = {}) {
      const plugin = moduleOfContext(ctx)
      if (!plugin) throw new Error('A lifecycle move runs in the context of the plugin whose table it moves a row of')
      const db = installedModuleDb(ctx.db, plugin)
      if (!(db instanceof PgTransaction)) throw new Error('A lifecycle move needs a transaction (inTransaction, or withDb on one): its audit entry and event go with it')
      const sources = sourcesOf(to)
      if (!sources.length) return null
      const values = { ...options.set, status: to } as T['$inferInsert']
      const [row] = await db.update(table).set(values).where(and(where, inArray(table.status, sources))).returning() as T['$inferSelect'][]
      if (!row) return null
      if (options.audit) await recordAudit(ctx, ctx, typeof options.audit === 'function' ? options.audit(row) : options.audit)
      if (options.event) {
        const event = await options.event(row)
        await emit(ctx, event.name, event.subject, event.data)
      }
      return row
    }
  }
}
