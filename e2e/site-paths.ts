import { fileURLToPath } from 'node:url'

/** Written by site-server.ts for the site tests: the API origin and a signed preview link of the home page. */
export const PREVIEW_FILE = fileURLToPath(new URL('.data/site-preview.json', import.meta.url))

/** Written by site-server.ts: the build token the site is built with, so a site's tests can check it never ships. */
export const SITE_TOKEN_FILE = fileURLToPath(new URL('.data/site-token', import.meta.url))
