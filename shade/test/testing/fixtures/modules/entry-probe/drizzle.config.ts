import { defineConfig } from 'drizzle-kit'

// Its migrations: `npx drizzle-kit generate --config test/testing/fixtures/modules/entry-probe/drizzle.config.ts` from
// shade/ (no database needed). Its collections' tables, tracked in its own history table.
export default defineConfig({
  dialect: 'postgresql',
  schema: ['./test/testing/fixtures/modules/entry-probe/server/collections.generated.sql.ts'],
  out: './test/testing/fixtures/modules/entry-probe/migrations',
  migrations: { table: '__drizzle_migrations_entry_probe' },
  strict: true
})
