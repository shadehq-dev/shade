import type { ServiceContext } from '../../kernel/context.ts'

/**
 * `ctx` whose database runs `change` once, just before the service's first write: its first transaction, or its first
 * insert outside one. What another request committed between the service's reads and its write (the concurrency pass's
 * interleavings), with the real services on the real test database.
 */
export function meanwhile(ctx: ServiceContext, change: () => Promise<unknown>): ServiceContext {
  let ran: Promise<unknown> | null = null
  const once = () => (ran ??= change())
  const db = new Proxy(ctx.db, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver)
      if (ran || typeof value !== 'function') return value
      if (property === 'transaction') {
        return async (...args: unknown[]) => {
          await once()
          return (value as (...args: unknown[]) => unknown).apply(target, args)
        }
      }
      if (property === 'insert') {
        // `insert(table).values(row)` is awaited as it is: the change runs first, then the insert.
        return (table: unknown) => {
          const builder = (value as (table: unknown) => { values: (row: unknown) => PromiseLike<unknown> }).call(target, table)
          return { values: (row: unknown) => ({ then: (resolve: (result: unknown) => unknown, reject: (error: unknown) => unknown) => once().then(() => builder.values(row)).then(resolve, reject) }) }
        }
      }
      return value
    }
  })
  // A copy with its getters as they are (the tests' contexts throw on the ports they don't give), and this database.
  return Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(ctx), db: { value: db, enumerable: true } }) as ServiceContext
}
