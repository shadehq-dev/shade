import type { Database } from '../../kernel/db/client.ts'

/** What the scoped handle sends around a statement (decision 0019 point 8.1): its transaction and the scope's settings. */
const SCOPE_FRAMING = /^\s*(begin\b|commit\b|rollback\b|savepoint\b|release savepoint\b|set transaction\b|select set_config\('shade\.owner')/i

/** The statements `work` sends to Postgres through `db`'s pool, leaving out the scoped handle's own framing. */
export async function statementsOf(db: Database, work: () => Promise<unknown>): Promise<string[]> {
  const seen: string[] = []
  const client = db.$client as unknown as { options: { debug?: (connection: number, query: string) => void } }
  client.options.debug = (_connection, query) => {
    if (!SCOPE_FRAMING.test(query)) seen.push(query)
  }
  try {
    await work()
  } finally {
    client.options.debug = undefined
  }
  return seen
}
