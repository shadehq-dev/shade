import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/*
 * What CI tests when (.github/workflows, decision 0005), read as text since GitHub Actions is off: ci.yml, on pull
 * requests and main, only lint, the typecheck and the tests of what changed; full.yml, weekly, by hand and before a
 * release, the browser tests by area (the framework lines and the starters are shade-frontend's); no job while the
 * repository is private (shade#286). A job is the block under its two-space key, a step each `- ` at six spaces in it.
 */

const read = (file: string) => readFileSync(fileURLToPath(new URL(`../../.github/workflows/${file}`, import.meta.url)), 'utf8').replaceAll('\r\n', '\n')
const workflows = { ci: read('ci.yml'), full: read('full.yml') }
type Workflow = keyof typeof workflows
const playwright = readFileSync(fileURLToPath(new URL('../../e2e/playwright.config.ts', import.meta.url)), 'utf8')

/** A job's text. */
function job(file: Workflow, name: string): string {
  const workflow = workflows[file]
  const start = workflow.search(new RegExp(`^  ${name}:\\s*$`, 'm'))
  if (start < 0) throw new Error(`No job ${name} in ${file}.yml`)
  const rest = workflow.slice(start + 1)
  const end = rest.search(/^ {2}[a-z][\w-]*:\s*$/m)
  return end < 0 ? rest : rest.slice(0, end)
}
const steps = (file: Workflow, name: string) => job(file, name).split(/^ {6}- /m).slice(1)
const stepRunning = (file: Workflow, name: string, command: string) => steps(file, name).find(step => step.includes(`run: ${command}`))
/** Every job's name, from the keys under `jobs:`. */
const jobs = (file: Workflow) => {
  const workflow = workflows[file]
  return [...workflow.slice(workflow.search(/^jobs:\s*$/m)).matchAll(/^ {2}([a-z][\w-]*):\s*$/gm)].map(([, name]) => name!)
}

describe('what CI tests when', () => {
  it('runs no job while the repository is private, each guarded on its own', () => {
    expect(jobs('ci')).toContain('check')
    for (const file of ['ci', 'full'] as const) {
      for (const name of jobs(file)) expect(job(file, name), `${file}: ${name}`).toMatch(/^ {4}if: \$\{\{ !github\.event\.repository\.private( && .*)? \}\}$/m)
    }
  })

  it('typechecks and tests only what a pull request changed, and everything on main', () => {
    expect(stepRunning('ci', 'check', 'pnpm test:affected typecheck')).toMatch(/if: github\.event_name == 'pull_request'/)
    expect(stepRunning('ci', 'check', 'pnpm test:affected --base')).toMatch(/if: github\.event_name == 'pull_request'/)
    expect(stepRunning('ci', 'check', 'pnpm typecheck')).toMatch(/if: github\.event_name != 'pull_request'/)
    expect(stepRunning('ci', 'check', 'pnpm test\n')).toMatch(/if: github\.event_name != 'pull_request'/)
    // pnpm's filter compares with the base branch, which a shallow checkout doesn't have.
    expect(steps('ci', 'check')[0]).toMatch(/fetch-depth: \$\{\{ github\.event_name == 'pull_request' && '0' \|\| '1' \}\}/)
  })

  it('runs the browser tests only in the full run, by every area the Playwright configuration knows, each in all its shards', () => {
    expect(workflows.ci).not.toContain('pnpm test:e2e')
    expect(workflows.full).not.toMatch(/^ {2}pull_request:/m)
    expect(job('full', 'e2e')).toMatch(/needs: e2e-build/)
    const shards = new Map<string, string[]>()
    for (const [, area, shard] of job('full', 'e2e').matchAll(/- \{ area: ([a-z]+), shard: (\d+\/\d+) \}/g)) shards.set(area!, [...shards.get(area!) ?? [], shard!])
    expect([...shards.keys()].sort()).toEqual(['admin', 'plugins'])
    // Shards 1/n to n/n, each once.
    for (const [area, list] of shards) {
      const count = Number(list[0]!.split('/')[1])
      expect(list, area).toEqual(Array.from({ length: count }, (_, index) => `${index + 1}/${count}`))
    }
    for (const area of ['plugins']) expect(playwright).toMatch(new RegExp(`^  ${area}: /`, 'm'))
    expect(stepRunning('full', 'e2e', 'pnpm test:e2e')).toMatch(/E2E_AREA: \$\{\{ matrix\.area \}\}/)
    expect(stepRunning('full', 'e2e', 'pnpm test:e2e')).toMatch(/E2E_SHARD: \$\{\{ matrix\.shard \}\}/)
  })

  it('builds the admin and the API once per run, and the browser test jobs use that build', () => {
    expect(stepRunning('full', 'e2e-build', 'node scripts/e2e-build.mjs')).toBeDefined()
    const upload = steps('full', 'e2e-build').find(step => step.startsWith('uses: actions/upload-artifact@'))
    // The admin's record is in a hidden folder (apps/admin/.output): without it the jobs would build again.
    expect(upload).toMatch(/name: e2e-build[\s\S]*apps\/admin\/\.output[\s\S]*apps\/api\/dist[\s\S]*include-hidden-files: true/)
    const download = steps('full', 'e2e').findIndex(step => step.startsWith('uses: actions/download-artifact@'))
    expect(steps('full', 'e2e')[download]).toMatch(/name: e2e-build\n\s+path: apps\n/)
    expect(download).toBeLessThan(steps('full', 'e2e').findIndex(step => step.includes('run: pnpm test:e2e')))
    // No build outside the script, which keeps the record.
    for (const workflow of Object.values(workflows)) expect(workflow).not.toContain('pnpm --filter @shadestack/admin build')
  })
})
