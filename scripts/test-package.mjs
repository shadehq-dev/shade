// A package's own tests, on its own: its `test` script (`pnpm test` in its folder, or `pnpm --filter <name> test`) runs
// this, which runs the root's Vitest (vitest.config.ts, with its projects) on the package's `test/` folder only, by
// SHADE_TEST_PACKAGE. So `pnpm --filter "...[origin/main]" test` runs the tests of the packages a branch changed and of
// the packages that depend on them (pnpm's own filter; `pnpm test:affected`). The root's `pnpm test` stays the full
// run, and the root's own tests (the scripts', `test/`) are `pnpm test:scripts`. Arguments go on to Vitest
// (`pnpm --filter @shadestack/plugin-sdk test -t "contract"`).
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

/**
 * The package a folder is, as SHADE_TEST_PACKAGE names it: its path from the repository's root, with `/` (`.` for the
 * root). Throws for a folder outside the repository, or one without a `test/` folder.
 */
export function testPackage(folder, repo = root) {
  const at = relative(resolve(repo), resolve(folder))
  if (at.startsWith('..') || resolve(repo, at) !== resolve(folder)) throw new Error(`${folder} is not in the repository`)
  const name = at ? at.split(sep).join('/') : '.'
  if (!existsSync(join(repo, at, 'test'))) throw new Error(`${name} has no test/ folder`)
  return name
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const only = testPackage(process.cwd())
    // Vitest's command, where its package.json's `bin` says (its exports give no subpath for it).
    const vitest = join(dirname(createRequire(join(root, 'package.json')).resolve('vitest/package.json')), 'vitest.mjs')
    const result = spawnSync(process.execPath, [vitest, 'run', ...process.argv.slice(2)], { cwd: root, stdio: 'inherit', env: { ...process.env, SHADE_TEST_PACKAGE: only } })
    process.exitCode = result.status ?? 1
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
