import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/*
 * What CI tests when (.github/workflows/ci.yml; decisions 0009 point 7 and 0020), read as text since GitHub Actions is
 * off: a pull request only what it changed, main and the nightly run everything, the browser tests by area, and the
 * framework lines; no job while the repository is private (shade#286). A job is the block under its two-space key, a step
 * each `- ` at six spaces in it.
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
/** Every job's name, from the keys under `jobs:`. */
const jobs = () => [...workflow.slice(workflow.search(/^jobs:\s*$/m)).matchAll(/^ {2}([a-z][\w-]*):\s*$/gm)].map(([, name]) => name!)
/** A job's own condition, beside the private repository's guard every job has. */
const runsWhen = (name: string) => /^ {4}if: \$\{\{ !github\.event\.repository\.private && \((.*)\) \}\}$/m.exec(job(name))?.[1]

describe('what CI tests when', () => {
  it('runs no job while the repository is private, each guarded on its own', () => {
    expect(jobs()).toContain('check')
    for (const name of jobs()) expect(job(name), name).toMatch(/^ {4}if: \$\{\{ !github\.event\.repository\.private( && \(.*\))? \}\}$/m)
  })

  it('typechecks and tests only what a pull request changed, and everything on main and at night', () => {
    expect(stepRunning('check', 'pnpm test:affected typecheck')).toMatch(/if: github\.event_name == 'pull_request'/)
    expect(stepRunning('check', 'pnpm test:affected --base')).toMatch(/if: github\.event_name == 'pull_request'/)
    expect(stepRunning('check', 'pnpm typecheck')).toMatch(/if: github\.event_name != 'pull_request'/)
    expect(stepRunning('check', 'pnpm test\n')).toMatch(/if: github\.event_name != 'pull_request'/)
    // The starters build on every run, whatever changed (scripts/starters.mjs).
    expect(stepRunning('check', 'pnpm test:starters')).not.toMatch(/if:/)
    // pnpm's filter compares with the base branch, which a shallow checkout doesn't have.
    expect(steps('check')[0]).toMatch(/fetch-depth: \$\{\{ github\.event_name == 'pull_request' && '0' \|\| '1' \}\}/)
  })

  it('runs the browser tests on main and at night, by every area the Playwright configuration knows, each in all its shards', () => {
    // The browser test jobs need the build job, so they run when it does.
    expect(runsWhen('e2e-build')).toBe('github.event_name == \'push\' || github.event.schedule == \'41 2 * * *\'')
    expect(job('e2e')).toMatch(/needs: e2e-build/)
    const shards = new Map<string, string[]>()
    for (const [, area, shard] of job('e2e').matchAll(/- \{ area: ([a-z]+), shard: (\d+\/\d+) \}/g)) shards.set(area!, [...shards.get(area!) ?? [], shard!])
    expect([...shards.keys()].sort()).toEqual(['admin', 'plugins', 'render'])
    // Shards 1/n to n/n, each once.
    for (const [area, list] of shards) {
      const count = Number(list[0]!.split('/')[1])
      expect(list, area).toEqual(Array.from({ length: count }, (_, index) => `${index + 1}/${count}`))
    }
    for (const area of ['render', 'plugins']) expect(playwright).toMatch(new RegExp(`^  ${area}: /`, 'm'))
    expect(stepRunning('e2e', 'pnpm test:e2e')).toMatch(/E2E_AREA: \$\{\{ matrix\.area \}\}/)
    expect(stepRunning('e2e', 'pnpm test:e2e')).toMatch(/E2E_SHARD: \$\{\{ matrix\.shard \}\}/)
  })

  it('builds the admin and the API once per run, and the browser test jobs use that build', () => {
    expect(stepRunning('e2e-build', 'node scripts/e2e-build.mjs')).toBeDefined()
    const upload = steps('e2e-build').find(step => step.startsWith('uses: actions/upload-artifact@'))
    // The admin's record is in a hidden folder (apps/admin/.output): without it the jobs would build again.
    expect(upload).toMatch(/name: e2e-build[\s\S]*apps\/admin\/\.output[\s\S]*apps\/api\/dist[\s\S]*include-hidden-files: true/)
    const download = steps('e2e').findIndex(step => step.startsWith('uses: actions/download-artifact@'))
    expect(steps('e2e')[download]).toMatch(/name: e2e-build\n\s+path: apps\n/)
    expect(download).toBeLessThan(steps('e2e').findIndex(step => step.includes('run: pnpm test:e2e')))
    // No build outside the script, which keeps the record.
    expect(workflow).not.toContain('pnpm --filter @shadestack/admin build')
  })

  it('runs the framework lines at night and by hand, each with its render bundles\' browser tests, the version through the environment', () => {
    expect(runsWhen('framework-lines')).toBe('github.event.schedule == \'41 2 * * *\' || (github.event_name == \'workflow_dispatch\' && inputs.framework != \'\')')
    expect(job('framework-lines')).toContain('node scripts/framework-matrix.mjs list')
    expect(stepRunning('frameworks', 'pnpm test:frameworks "$FRAMEWORK" "$LINE" --e2e')).toBeDefined()
    // Never `${{ inputs.version }}` inside a script: it reaches the shell only as an environment variable.
    for (const step of [...steps('framework-lines'), ...steps('frameworks')]) expect(step.split('env:')[0]).not.toMatch(/\$\{\{ (inputs|matrix)\.(version|framework|line)/)
  })
})
