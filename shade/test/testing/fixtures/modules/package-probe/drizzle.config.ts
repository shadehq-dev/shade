import { defineConfig } from 'drizzle-kit'

// Its migrations: `npx drizzle-kit generate --config kernel/modules/fixtures/package-probe/drizzle.config.ts` from
// shade/ (no database needed). Its own table and its collection's tables, tracked in its own history table.
export default defineConfig({
  dialect: 'postgresql',
  schema: ['./kernel/modules/fixtures/package-probe/server/notes.sql.ts', './kernel/modules/fixtures/package-probe/server/collections.generated.sql.ts'],
  out: './kernel/modules/fixtures/package-probe/migrations',
  migrations: { table: '__drizzle_migrations_dev_probe' },
  strict: true
})
