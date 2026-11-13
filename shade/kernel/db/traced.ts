import { isTracing, span } from '../trace.ts'

/*
 * A plugin's database calls as spans (decision 0019 point 11.3, answers): every query a plugin's `ctx.db` runs is a span
 * `ctx.db <select|insert|update|delete|other>` with `plugin` set, never the SQL's text or values. Made at the narrowest
 * point drizzle gives: the session's `prepareQuery`, which every builder and `execute` goes through, so the plugin's db is
 * the same object with another session on it (`Object.create`), still a `Database` or a transaction, and `instanceof`
 * still holds. Only made while an exporter is set (`isTracing`): otherwise the plugin gets the plain handle.
 */

interface Prepared {
  execute: (...args: unknown[]) => Promise<unknown>
  all?: (...args: unknown[]) => Promise<unknown>
}

interface Session {
  prepareQuery: (query: { sql: string }, ...rest: unknown[]) => Prepared
}

/** The handles made here: what they wrap and for which plugin, so wrapping one twice (`forPlugin` on a plugin's context) is a no-op. */
const made = new WeakMap<object, { raw: object, plugin: string }>()

const OPERATION = /^\s*\(?\s*(select|insert|update|delete|with)\b/i

/** The statement's kind: its first word if it is one of the usual ones, else `other`. Nothing else of the SQL leaves. */
export const operationOf = (sql: string): string => {
  const word = OPERATION.exec(sql)?.[1]?.toLowerCase()
  return word === 'with' || !word ? 'other' : word
}

function tracedSession(session: Session, plugin: string): Session {
  return Object.create(session, {
    prepareQuery: {
      value: (query: { sql: string }, ...rest: unknown[]) => {
        const prepared = session.prepareQuery(query, ...rest)
        const operation = operationOf(query.sql)
        const traced = (method: 'execute' | 'all') => (...args: unknown[]) =>
          span(`ctx.db ${operation}`, { plugin, 'db.operation': operation }, () => prepared[method]!(...args))
        return Object.create(prepared, {
          execute: { value: traced('execute') },
          ...(prepared.all ? { all: { value: traced('all') } } : {})
        }) as Prepared
      }
    }
  }) as Session
}

/** `db` (a database or a transaction handle) with its queries as `plugin`'s spans; `db` itself while nothing is exported. */
export function tracedDb<D extends object>(db: D, plugin: string): D {
  if (!isTracing()) return db
  const known = made.get(db)
  if (known?.plugin === plugin) return db
  const raw = known?.raw ?? db
  const session = (raw as { session?: Session }).session
  if (!session) return db
  const wrapped = Object.create(raw, { session: { value: tracedSession(session, plugin) } }) as D
  made.set(wrapped, { raw, plugin })
  return wrapped
}
