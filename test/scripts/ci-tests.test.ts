import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/*
 * What CI tests when (.github/workflows/ci.yml; decisions 0009 point 7 and 0020), read as text since GitHub Actions is
 * off: a pull request only what it changed, main and the nightly run everything, the browser tests by area, and the
 * framework lines. A job is the block under its two-space key, a step each `- ` at six spaces in it.
 */

const workflow = readFileSync(fileURLToPath(new URL('../../.github/workflows/ci.yml', import.meta.url)), 'utf8').replaceAll('\r\n', '\n')
const playwright = readFileSync(fileURLToPath(new URL('../../e2e/playwright.config.ts', import.meta.url)), 'utf8')

/** A job's text. */
function job(name: string): string {
  const start = workflow.search(new RegExp(`^  ${name}:\\s*$`, 'm'))
  if (start < 0) throw new Error(`No job ${name} in ci.yml`)
  const rest = workflow.slice(start + 1)
  const end = rest.search(/^ {2}[a-z][\w-]*:\s*$/m)
  return end < 0 ? rest : rest.slice(0, end)
}
const steps = (name: string) => job(name).split(/^ {6}- /m).slice(1)
const stepRunning = (name: string, command: string) => steps(name).find(step => step.includes(`run: ${command}`))

describe('what CI tests when', () => {
  it('typechecks and tests only what a pull request changed, and everything on main and at night', () => {
    expect(stepRunning('check', 'pnpm test:affected typecheck')).toMatch(/if: github\.event_name == 'pull_request'/)
    expect(stepRunning('check', 'pnpm test:affected --base')).toMatch(/if: github\.event_name == 'pull_request'/)
    expect(stepRunning('check', 'pnpm typecheck')).toMatch(/if: github\.event_name != 'pull_request'/)
    expect(stepRunning('check', 'pnpm test\n')).toMatch(/if: github\.event_name != 'pull_request'/)
    // pnpm's filter compares with the base branch, which a shallow checkout doesn't have.
    expect(steps('check')[0]).toMatch(/fetch-depth: \$\{\{ github\.event_name == 'pull_request' && '0' \|\| '1' \}\}/)
  })

  it('runs the browser tests on main and at night, by every area the Playwright configuration knows', () => {
    expect(job('e2e')).toMatch(/if: github\.event_name == 'push' \|\| github\.event\.schedule == '41 2 \* \* \*'/)
    expect(job('e2e')).toMatch(/area: \[admin, plugins, render\]/)
    for (const area of ['render', 'plugins']) expect(playwright).toMatch(new RegExp(`^  ${area}: /`, 'm'))
    expect(stepRunning('e2e', 'pnpm test:e2e')).toMatch(/E2E_AREA: \$\{\{ matrix\.area \}\}/)
  })

  it('runs the framework lines at night and by hand, each with its render bundles\' browser tests, the version through the environment', () => {
    expect(job('framework-lines')).toMatch(/if: github\.event\.schedule == '41 2 \* \* \*' \|\| \(github\.event_name == 'workflow_dispatch' && inputs\.framework != ''\)/)
    expect(job('framework-lines')).toContain('node scripts/framework-matrix.mjs list')
    expect(stepRunning('frameworks', 'pnpm test:frameworks "$FRAMEWORK" "$LINE" --e2e')).toBeDefined()
    // Never `${{ inputs.version }}` inside a script: it reaches the shell only as an environment variable.
    for (const step of [...steps('framework-lines'), ...steps('frameworks')]) expect(step.split('env:')[0]).not.toMatch(/\$\{\{ (inputs|matrix)\.(version|framework|line)/)
  })
})
