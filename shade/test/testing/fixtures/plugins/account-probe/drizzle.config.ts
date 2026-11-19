import { defineConfig } from 'drizzle-kit'

// Its migrations: `npx drizzle-kit generate --config test/testing/fixtures/plugins/account-probe/drizzle.config.ts` from
// shade/ (no database needed). Its own tables, tracked in its own history table.
export default defineConfig({
  dialect: 'postgresql',
  schema: ['./test/testing/fixtures/plugins/account-probe/server/notes.sql.ts', './test/testing/fixtures/plugins/account-probe/server/places.sql.ts', './test/testing/fixtures/plugins/account-probe/server/profiles.sql.ts'],
  out: './test/testing/fixtures/plugins/account-probe/migrations',
  migrations: { table: '__drizzle_migrations_account_probe' },
  strict: true
})
