import { fileURLToPath } from 'node:url'

/** Written by site-server.ts for the site tests: the API origin and a signed preview link of the home page. */
export const PREVIEW_FILE = fileURLToPath(new URL('.data/site-preview.json', import.meta.url))
