import { defineConfig } from 'drizzle-kit'

// Its migrations: `npx drizzle-kit generate --config test/testing/fixtures/plugins/organisation-probe/drizzle.config.ts`
// from shade/ (no database needed). Its own tables, tracked in its own history table.
export default defineConfig({
  dialect: 'postgresql',
  schema: ['./test/testing/fixtures/plugins/organisation-probe/server/documents.sql.ts'],
  out: './test/testing/fixtures/plugins/organisation-probe/migrations',
  migrations: { table: '__drizzle_migrations_organisation_probe' },
  strict: true
})
