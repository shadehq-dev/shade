import { defineConfig } from 'drizzle-kit'

// drizzle-kit runs from shade/; load the repo-root .env when present.
try {
  process.loadEnvFile('../.env')
} catch {}

const url = process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL is not set (see .env.example)')

export default defineConfig({
  dialect: 'postgresql',
  schema: './db/schema/index.ts',
  out: './db/migrations',
  dbCredentials: { url },
  strict: true,
  verbose: true
})
