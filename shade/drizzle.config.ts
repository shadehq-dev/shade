import { defineConfig } from 'drizzle-kit'

// drizzle-kit runs from shade/; load the repo-root .env when present.
try {
  process.loadEnvFile('../.env')
} catch {
  // No .env file: use the environment as it is.
}

// The database's owner: only it may change the schema (decision 0007 point 9).
const url = process.env.DATABASE_OWNER_URL
if (!url) throw new Error('DATABASE_OWNER_URL is not set (see .env.example)')

export default defineConfig({
  dialect: 'postgresql',
  // Every feature keeps its tables next to its service, in `*.sql.ts` files.
  // One level under kernel/ only: core's fixture modules (shade/test/testing/fixtures/modules) keep tables of their own.
  // A ported module's parts live under modules/<module>/<part>/ since RS9a.
  schema: ['./kernel/*/*.sql.ts', './features/**/*.sql.ts', './business/**/*.sql.ts', './modules/**/*.sql.ts'],
  out: './kernel/db/migrations',
  dbCredentials: { url },
  strict: true,
  verbose: true
})
