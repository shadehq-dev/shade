import { defineConfig } from 'drizzle-kit'

// drizzle-kit runs from packages/db; load the repo-root .env when present.
try {
  process.loadEnvFile('../../.env')
} catch {}

const url = process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL is not set (see .env.example)')

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/index.ts',
  out: './migrations',
  dbCredentials: { url },
  strict: true,
  verbose: true
})
