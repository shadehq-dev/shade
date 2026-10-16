import { defineConfig } from 'drizzle-kit'

// drizzle-kit runs from shade/; load the repo-root .env when present.
try {
  process.loadEnvFile('../.env')
} catch {
  // No .env file: use the environment as it is.
}

const url = process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL is not set (see .env.example)')

export default defineConfig({
  dialect: 'postgresql',
  // Every feature keeps its tables next to its service, in `*.sql.ts` files.
  // One level under platform/: core's fixture plugins (platform/plugins/fixtures) keep tables of their own.
  schema: ['./platform/*/*.sql.ts', './features/**/*.sql.ts'],
  out: './platform/db/migrations',
  dbCredentials: { url },
  strict: true,
  verbose: true
})
