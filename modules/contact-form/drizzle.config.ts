import { defineConfig } from 'drizzle-kit'

// Module migrations live next to the module and are tracked in their own migrations table.
try {
  process.loadEnvFile('../../.env')
} catch {}

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db.ts',
  out: './migrations',
  dbCredentials: { url: process.env.DATABASE_URL ?? '' },
  migrations: { table: '__drizzle_migrations_contact_form' },
  strict: true
})
