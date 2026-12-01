// One shard of the browser tests, for CI's jobs (.github/workflows/ci.yml): e2e/run.ts adds `--shard=<E2E_SHARD>` to
// Playwright's arguments unless they name a shard already. Without E2E_SHARD a run is as it was: every spec.
// A `--` that `pnpm test:e2e -- <spec names>` forwards is dropped: Playwright reads what follows it as no filter at all.

/** Playwright's arguments for a run: `args`, with E2E_SHARD's shard when they name none. */
export function playwrightArgs(given, env = process.env) {
  const args = given.filter(arg => arg !== '--')
  const shard = env.E2E_SHARD
  if (shard === undefined || shard === '' || args.some(arg => arg === '--shard' || arg.startsWith('--shard='))) return args
  const [, index, count] = /^(\d+)\/(\d+)$/.exec(shard) ?? []
  if (!index || Number(index) < 1 || Number(index) > Number(count)) throw new Error(`E2E_SHARD must be <shard>/<shards>, such as 1/2, not "${shard}"`)
  return [...args, `--shard=${shard}`]
}
