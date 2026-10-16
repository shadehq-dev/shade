// @ts-check
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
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

// Plugin folders in development mode (SHADE_DEV_PLUGINS: comma-separated, relative to the repository, decision 0044).
const repository = fileURLToPath(new URL('../../', import.meta.url))
const devPlugins = (process.env.SHADE_DEV_PLUGINS ?? '').split(',').map(part => part.trim()).filter(Boolean).map(part => resolve(repository, part))

export default defineConfig({
  // No `site`: the shade() integration takes it from the CMS's Site URL setting (decision 0049).
  // The site runner builds each version into a folder of its own (runner/runner.mjs).
  ...(process.env.SITE_OUT_DIR ? { outDir: process.env.SITE_OUT_DIR } : {}),
  // Every page is prerendered; only routes with `export const prerender = false` (the preview) run on the server.
  output: 'static',
  adapter: node({ mode: 'standalone' }),
  // SHADE (decision 0042): its environment, the blocks of installed plugin packages, media copied into the build, the
  // search index and a Content-Security-Policy in every page.
  integrations: [shade({ devPlugins })]
})
