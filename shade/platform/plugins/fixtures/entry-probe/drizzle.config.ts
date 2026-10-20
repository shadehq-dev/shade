import { defineConfig } from 'drizzle-kit'

// Its migrations: `npx drizzle-kit generate --config platform/plugins/fixtures/entry-probe/drizzle.config.ts` from
// shade/ (no database needed). Its collections' tables, tracked in its own history table.
export default defineConfig({
  dialect: 'postgresql',
  schema: ['./platform/plugins/fixtures/entry-probe/server/collections.generated.sql.ts'],
  out: './platform/plugins/fixtures/entry-probe/migrations',
  migrations: { table: '__drizzle_migrations_entry_probe' },
  strict: true
})
