import { defineConfig } from 'drizzle-kit'

// Its migrations: `npx drizzle-kit generate --config test/testing/fixtures/plugins/slot-probe/drizzle.config.ts` from
// shade/ (no database needed). Its collection's tables, tracked in its own history table.
export default defineConfig({
  dialect: 'postgresql',
  schema: ['./test/testing/fixtures/plugins/slot-probe/server/collections.generated.sql.ts'],
  out: './test/testing/fixtures/plugins/slot-probe/migrations',
  migrations: { table: '__drizzle_migrations_slot_probe' },
  strict: true
})
