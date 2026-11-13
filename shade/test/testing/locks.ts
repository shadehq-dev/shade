import { sql } from 'drizzle-orm'
import { advisoryLock, type Database } from '../../kernel/db/index.ts'

/**
 * Holds an advisory lock in a transaction of its own, so a test can line up concurrent writes at it (the concurrency
 * pass, 13 November 2026): start them, `waiting(n)` until n of them wait for a lock, then `release()` and await them.
 * Whatever each read before it waited is what it read before the other wrote.
 */
export async function holdLock(db: Database, key: string): Promise<{ waiting: (count: number) => Promise<void>, release: () => Promise<void> }> {
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  let locked!: () => void
  const taken = new Promise<void>((resolve) => {
    locked = resolve
  })
  const holding = db.transaction(async (tx) => {
    await advisoryLock(tx, key)
    locked()
    await held
  })
  await taken
  return {
    async waiting(count) {
      for (let tries = 0; ; tries++) {
        const [row] = await db.execute<{ count: string }>(sql`select count(*)::text as count from pg_locks
          where not granted and database = (select oid from pg_database where datname = current_database())`)
        if (Number(row!.count) >= count) return
        if (tries > 200) throw new Error(`Only ${row!.count} of ${count} writes came to wait for a lock`)
        await new Promise(resolve => setTimeout(resolve, 25))
      }
    },
    async release() {
      release()
      await holding
    }
  }
}
