// @ts-check
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { defineConfig } from 'astro/config'
import node from '@astrojs/node'
import { shade } from '@shadecms/astro/integration'

// Load the repo-root .env for local builds (Coolify injects real env vars in production). Variables that are
// already set win, so a build can be pointed elsewhere from the command line.
try {
  for (const [name, value] of Object.entries(parseEnv(readFileSync('../../.env', 'utf8')))) process.env[name] ??= value
} catch {
  // No .env file: use the environment as it is.
}

export default defineConfig({
  site: process.env.SITE_URL || 'http://localhost:4321',
  // The site runner builds each version into a folder of its own (runner/runner.mjs).
  ...(process.env.SITE_OUT_DIR ? { outDir: process.env.SITE_OUT_DIR } : {}),
  // Every page is prerendered; only routes with `export const prerender = false` (the preview) run on the server.
  output: 'static',
  adapter: node({ mode: 'standalone' }),
  // SHADE (decision 0042): its environment, media copied into the build, the search index and a
  // Content-Security-Policy in every page.
  integrations: [shade()]
})
