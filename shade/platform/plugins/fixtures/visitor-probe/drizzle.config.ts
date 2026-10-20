import { defineConfig } from 'drizzle-kit'

// Its migrations: `npx drizzle-kit generate --config platform/plugins/fixtures/visitor-probe/drizzle.config.ts` from
// shade/ (no database needed). Its own tables, tracked in its own history table.
export default defineConfig({
  dialect: 'postgresql',
  schema: ['./platform/plugins/fixtures/visitor-probe/server/notes.sql.ts', './platform/plugins/fixtures/visitor-probe/server/places.sql.ts'],
  out: './platform/plugins/fixtures/visitor-probe/migrations',
  migrations: { table: '__drizzle_migrations_visitor_probe' },
  strict: true
})
