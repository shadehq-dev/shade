import { defineConfig } from 'drizzle-kit'

// drizzle-kit runs from shade/; load the repo-root .env when present.
try {
  process.loadEnvFile('../.env')
} catch {}

const url = process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL is not set (see .env.example)')

export default defineConfig({
  dialect: 'postgresql',
  // Every feature keeps its tables next to its service, in `*.sql.ts` files.
  schema: ['./platform/**/*.sql.ts', './features/**/*.sql.ts'],
  out: './platform/db/migrations',
  dbCredentials: { url },
  strict: true,
  verbose: true
})
