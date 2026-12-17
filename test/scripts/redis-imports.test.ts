import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'
import { beforeAll, describe, expect, it } from 'vitest'

/*
 * Redis is reached only through the ports on the service context (decision 0007 point 3): `pnpm lint` refuses an
 * import of its client, `ioredis`, anywhere but the API's driver (`apps/api/src/redis/`), modules and core included.
 */

const root = fileURLToPath(new URL('../..', import.meta.url))
// Only the rule these tests read runs; the config is still the repository's own, as `pnpm lint` loads it. Without type
// information: the files linted here are made up, so no TypeScript project holds them, and the rule needs none.
const eslint = new ESLint({
  cwd: root,
  ruleFilter: ({ ruleId }) => ruleId === 'no-restricted-imports',
  overrideConfig: { languageOptions: { parserOptions: { projectService: false } } }
})

/** The no-restricted-imports messages for `code` as if it were the file `path`. */
async function refusals(path: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: `${root}${path}` })
  return (result?.messages ?? []).filter(message => message.ruleId === 'no-restricted-imports').map(message => message.message)
}

const IMPORT = 'import { Redis } from \'ioredis\'\n\nexport const client = new Redis()\n'

describe('the Redis client\'s place (decision 0007)', () => {
  // ESLint loads the config, Nuxt's and every module in it, on its first lint: about two seconds, and on a busy
  // machine more than a test's five, so it is loaded once here with its own time and each test only lints.
  beforeAll(async () => {
    await eslint.lintText('', { filePath: `${root}shade/index.ts` })
  }, 60_000)

  it.each([
    'shade/kernel/coordination/redis.ts',
    'shade/modules/kv/kv/server/kv.ts',
    'shade/module-sdk/server.ts',
    'shade/test/testing/fixtures/modules/package-probe/server/redis.ts',
    'apps/api/src/bootstrap/runtime.ts',
    'apps/api/src/sandbox/redis.ts',
    'packages/svg/src/redis.ts',
    'e2e/tests/redis.spec.ts',
    'scripts/redis.mjs'
  ])('refuses ioredis in %s', async (path) => {
    expect(await refusals(path, IMPORT)).toEqual([expect.stringContaining('Only apps/api/src/redis/ imports a Redis client')])
  })

  it('allows it in the API\'s Redis driver', async () => {
    expect(await refusals('apps/api/src/redis/driver.ts', IMPORT)).toEqual([])
  })

  it('keeps the other folder rules beside it', async () => {
    expect(await refusals('shade/modules/search/search/shared/x.ts', 'import { db } from \'../server/forms\'\n\nexport const x = db\n')).toEqual([expect.stringContaining('shared/ is browser-safe')])
  })

  it('lints core also where the repository is the SHADE workspace\'s submodule', async () => {
    // The workspace's .gitmodules names its submodules' folders; shade/ and docs/ are folders here too
    // (eslint.config.mjs).
    for (const path of ['shade/kernel/actor.ts', 'docs/x.ts']) {
      expect(await eslint.isPathIgnored(`${root}${path}`), path).toBe(false)
    }
  })
})
