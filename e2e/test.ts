import { test as base } from '@playwright/test'
import { e2eAuthFile, e2eBaseUrl } from './servers.ts'

/*
 * What the browser tests import instead of `@playwright/test`: the same API, with each worker on its own server
 * (servers.ts): its address and its signed-in admin. They stay options (built-in ones, overridden), so a spec can
 * still sign out with `test.use({ storageState: … })`. `pnpm lint` keeps the specs on this file.
 */
export * from '@playwright/test'

/* eslint-disable no-empty-pattern -- Playwright fixtures name what they use in their first argument: here nothing. */
export const test = base.extend({
  baseURL: async ({}, use, testInfo) => use(e2eBaseUrl(testInfo.parallelIndex)),
  storageState: async ({}, use, testInfo) => use(e2eAuthFile(testInfo.parallelIndex))
})
/* eslint-enable no-empty-pattern */
