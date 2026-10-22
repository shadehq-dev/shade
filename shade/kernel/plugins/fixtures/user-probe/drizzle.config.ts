import { defineConfig } from 'drizzle-kit'

// Its migrations: `npx drizzle-kit generate --config kernel/plugins/fixtures/user-probe/drizzle.config.ts` from
// shade/ (no database needed). Its own tables, tracked in its own history table.
export default defineConfig({
  dialect: 'postgresql',
  schema: ['./kernel/plugins/fixtures/user-probe/server/notes.sql.ts', './kernel/plugins/fixtures/user-probe/server/places.sql.ts'],
  out: './kernel/plugins/fixtures/user-probe/migrations',
  migrations: { table: '__drizzle_migrations_user_probe' },
  strict: true
})
