import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { affected, GITLEAKS, HADOLINT, isDockerfile, OSV_SCANNER, SEMGREP, semgrep, TRIVY } from '../../scripts/security-scan.mjs'

/*
 * The CI jobs of decision 0018 (`security`, `changes`, `dependencies`, `code` and `dockerfile` in
 * .github/workflows/ci.yml, `image` and `scans` in full.yml), read as text: GitHub Actions cannot run them while it is
 * off, so what they must keep is checked here. A job is the block under its two-space key, a step each `- ` at six
 * spaces in it.
 */

// Git may check the file out with CRLF line ends on Windows.
const read = (file: string) => readFileSync(fileURLToPath(new URL(`../../.github/workflows/${file}`, import.meta.url)), 'utf8').replaceAll('\r\n', '\n')
const workflows = { ci: read('ci.yml'), full: read('full.yml') }
type Workflow = keyof typeof workflows

/** A job's text. */
function job(file: Workflow, name: string): string {
  const workflow = workflows[file]
  const start = workflow.search(new RegExp(`^  ${name}:\\s*$`, 'm'))
  if (start < 0) throw new Error(`No job ${name} in ${file}.yml`)
  const rest = workflow.slice(start + 1)
  const end = rest.search(/^ {2}[a-z][\w-]*:\s*$/m)
  return end < 0 ? rest : rest.slice(0, end)
}

/** The steps of a job, each as its text. */
const steps = (file: Workflow, name: string) => job(file, name).split(/^ {6}- /m).slice(1)

/** A step's command, its folded lines joined as YAML's `>-` joins them. */
const command = (step: string) => step.slice(step.indexOf('run: >-') + 'run: >-'.length).split('\n').map(line => line.trim()).filter(Boolean).join(' ')

describe('the security CI jobs (decision 0018)', () => {
  it('runs gitleaks and Trivy at the versions the local scans pin', () => {
    expect(steps('ci', 'security').filter(step => step.includes(GITLEAKS))).toHaveLength(1)
    expect(steps('full', 'image').filter(step => step.includes(TRIVY))).toHaveLength(2)
  })

  it('runs OSV-Scanner, Semgrep and hadolint at the versions the local scans pin, on a change and in the full run', () => {
    for (const [name, image] of [['dependencies', OSV_SCANNER], ['code', SEMGREP], ['dockerfile', HADOLINT]] as const) {
      expect(steps('ci', name).filter(step => step.includes(image)), name).toHaveLength(1)
      expect(steps('full', 'scans').filter(step => step.includes(image)), name).toHaveLength(1)
    }
  })

  it('runs Semgrep with the local scan\'s rules and arguments, metrics off', () => {
    const local = semgrep().join(' ')
    expect(local).toContain('--metrics=off')
    const runs = [...steps('ci', 'code'), ...steps('full', 'scans')].filter(step => step.includes(SEMGREP))
    expect(runs).toHaveLength(2)
    for (const step of runs) expect(command(step)).toContain(`${SEMGREP} ${local}`)
  })

  it('runs a pull request\'s scans only when what it changes needs them', () => {
    expect(steps('ci', 'changes').some(step => step.includes('node scripts/security-scan.mjs changed'))).toBe(true)
    for (const [name, output] of [['dependencies', 'deps'], ['code', 'code'], ['dockerfile', 'dockerfile']]) {
      expect(job('ci', name), name).toMatch(/^ {4}needs: changes$/m)
      expect(job('ci', name), name).toMatch(new RegExp(`^ {4}if: .*needs\\.changes\\.outputs\\.${output} == 'true' \\}\\}$`, 'm'))
    }
  })

  it('keeps no token in the checkouts it mounts into the scanners\' containers', () => {
    for (const [file, name] of [['ci', 'security'], ['ci', 'dependencies'], ['ci', 'code'], ['ci', 'dockerfile'], ['full', 'scans']] as const) {
      const checkout = steps(file, name).find(step => step.startsWith('uses: actions/checkout@'))
      expect(checkout, name).toMatch(/^\s+persist-credentials: false$/m)
    }
  })

  it('reports every scan of the image and the smoke test, even when an earlier one fails', () => {
    const image = steps('full', 'image')
    const first = image.findIndex(step => step.includes(TRIVY))
    expect(first).toBeGreaterThan(0)
    const after = image.slice(first + 1)
    expect(after.some(step => step.includes('deploy-smoke.mjs'))).toBe(true)
    // `!cancelled()`, not `always()`: a cancelled run stops; a failed step still fails the job.
    for (const step of after) expect(step, step.split('\n')[0]).toMatch(/^\s+if: \$\{\{ !cancelled\(\) \}\}$/m)
  })

  it('reports every scan of the full run, even when an earlier one fails', () => {
    const scans = steps('full', 'scans')
    const first = scans.findIndex(step => step.includes(OSV_SCANNER))
    expect(first).toBeGreaterThan(0)
    for (const step of scans.slice(first + 1)) expect(step, step.split('\n')[0]).toMatch(/^\s+if: \$\{\{ !cancelled\(\) \}\}$/m)
  })
})

describe('which scans a change needs', () => {
  it('scans the lockfiles for a lockfile, the code for code and the Dockerfiles for a Dockerfile', () => {
    expect(affected(['pnpm-lock.yaml'])).toEqual({ deps: true, code: false, dockerfile: false })
    expect(affected(['osv-scanner.toml', 'README.md'])).toEqual({ deps: true, code: false, dockerfile: false })
    expect(affected(['apps/api/src/server.ts'])).toEqual({ deps: false, code: true, dockerfile: false })
    expect(affected(['scripts/e2e-build.mjs', '.semgrepignore'])).toEqual({ deps: false, code: true, dockerfile: false })
    expect(affected(['apps/api/Dockerfile'])).toEqual({ deps: false, code: false, dockerfile: true })
    expect(affected(['docs/decisions/index.md'])).toEqual({ deps: false, code: false, dockerfile: false })
  })

  it('runs every scan when the scans themselves change', () => {
    for (const path of ['scripts/security-scan.mjs', '.github/workflows/ci.yml']) {
      expect(affected([path]), path).toEqual({ deps: true, code: true, dockerfile: true })
    }
  })

  it('knows a Dockerfile by its name in any folder, and nothing else', () => {
    for (const path of ['Dockerfile', 'apps/api/Dockerfile', 'deploy/Dockerfile.worker', 'deploy/api.Dockerfile']) expect(isDockerfile(path), path).toBe(true)
    for (const path of ['test/scripts/dockerfile.test.ts', 'Dockerfiles/readme.md', '.dockerignore']) expect(isDockerfile(path), path).toBe(false)
  })
})
