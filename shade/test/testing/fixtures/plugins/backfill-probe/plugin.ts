import { definePlugin } from '@shadestack/plugin-sdk/server'

/** The tries of a batch the worker makes before a task is failed (core's `DATA_MIGRATION_RETRIES` + 1). */
const TRIES = 5
/** How many tries of `flaky` failed so far: all of its first round, so it fails, and none after an admin's Retry. */
let flakyTries = 0

/**
 * A fixture of core's browser tests (decision 0002 point 6.1): a trusted plugin with three background data migrations, which
 * keep nothing. The browser tests install it switched off, so its tasks wait in every instance until
 * `data-migrations.spec.ts` switches it on (and off again at its end). `count` counts to 30, ten a batch, and is done;
 * `slow` does one row a batch, five in all, with a minute between batches, so it is running while the test pauses and
 * resumes it; `flaky` fails every try of its first round, so it is failed with its error shown, and goes through once
 * the test retries it. No instance ever has it.
 */
export default definePlugin({
  name: 'backfill-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a plugin with background data migrations.',
  dataMigrations: {
    count: {
      version: 1,
      pauseMs: 0,
      run: async (_ctx, { cursor }) => {
        const next = (typeof cursor === 'number' ? cursor : 0) + 10
        return { cursor: next, done: next >= 30, processed: 10, total: 30 }
      }
    },
    slow: {
      version: 1,
      pauseMs: 60_000,
      run: async (_ctx, { cursor }) => {
        const next = (typeof cursor === 'number' ? cursor : 0) + 1
        return { cursor: next, done: next >= 5, processed: 1, total: 5 }
      }
    },
    flaky: {
      version: 1,
      pauseMs: 0,
      run: async () => {
        if (++flakyTries <= TRIES) throw new Error('The price list is not there yet')
        return { cursor: null, done: true, processed: 5, total: 5 }
      }
    }
  }
})
