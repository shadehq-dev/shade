import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

/*
 * Redis is reached only through the ports on the service context (decision 0003 point 3): `pnpm lint` refuses an
 * import of its client, `ioredis`, anywhere but the API's driver (`apps/api/src/redis/`), plugins and core included.
 */

const root = fileURLToPath(new URL('..', import.meta.url))
const eslint = new ESLint({ cwd: root })

/** The no-restricted-imports messages for `code` as if it were the file `path`. */
async function refusals(path: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: `${root}${path}` })
  return (result?.messages ?? []).filter(message => message.ruleId === 'no-restricted-imports').map(message => message.message)
}

const IMPORT = 'import { Redis } from \'ioredis\'\n\nexport const client = new Redis()\n'

describe('the Redis client\'s place (decision 0003)', () => {
  it.each([
    'shade/kernel/coordination/redis.ts',
    'shade/features/kv/server/kv.ts',
    'shade/plugin-sdk/server.ts',
    'shade/kernel/plugins/fixtures/package-probe/server/redis.ts',
    'apps/api/src/bootstrap/runtime.ts',
    'apps/api/src/sandbox/redis.ts',
    'packages/client/src/redis.ts',
    'e2e/tests/redis.spec.ts',
    'scripts/redis.mjs'
  ])('refuses ioredis in %s', async (path) => {
    expect(await refusals(path, IMPORT)).toEqual([expect.stringContaining('Only apps/api/src/redis/ imports a Redis client')])
  })

  it('allows it in the API\'s Redis driver', async () => {
    expect(await refusals('apps/api/src/redis/driver.ts', IMPORT)).toEqual([])
  })

  it('keeps the other folder rules beside it', async () => {
    expect(await refusals('shade/features/forms/shared/x.ts', 'import { db } from \'../server/forms\'\n\nexport const x = db\n')).toEqual([expect.stringContaining('shared/ is browser-safe')])
  })
})
