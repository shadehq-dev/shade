// Vitest's global setup of the Postgres tests (vitest.config.ts, project `db`): their server is up before they start.
import { ensureTestDatabase } from './test-database.mjs'

export default function setup(): void {
  ensureTestDatabase()
}
