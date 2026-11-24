import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { GITLEAKS, TRIVY } from '../../scripts/security-scan.mjs'

/*
 * The CI jobs of decision 0019 (`security` in .github/workflows/ci.yml, `image` in full.yml), read as text: GitHub
 * Actions cannot run them while it is off, so what they must keep is checked here. A job is the block under its
 * two-space key, a step each `- ` at six spaces in it.
 */

// Git may check the file out with CRLF line ends on Windows.
const read = (file: string) => readFileSync(fileURLToPath(new URL(`../../.github/workflows/${file}`, import.meta.url)), 'utf8').replaceAll('\r\n', '\n')
const workflows = { security: read('ci.yml'), image: read('full.yml') }

/** The steps of a job, each as its text. */
function steps(job: keyof typeof workflows): string[] {
  const workflow = workflows[job]
  const start = workflow.search(new RegExp(`^  ${job}:\\s*$`, 'm'))
  if (start < 0) throw new Error(`No job ${job}`)
  const rest = workflow.slice(start + 1)
  const end = rest.search(/^ {2}[a-z][\w-]*:\s*$/m)
  const block = end < 0 ? rest : rest.slice(0, end)
  return block.split(/^ {6}- /m).slice(1)
}

describe('the security CI jobs (decision 0019)', () => {
  it('runs gitleaks and Trivy at the versions the local scans pin', () => {
    expect(steps('security').filter(step => step.includes(GITLEAKS))).toHaveLength(1)
    expect(steps('image').filter(step => step.includes(TRIVY))).toHaveLength(2)
  })

  it('keeps no token in the checkout it mounts into gitleaks\' container', () => {
    const checkout = steps('security').find(step => step.startsWith('uses: actions/checkout@'))
    expect(checkout).toMatch(/^\s+persist-credentials: false$/m)
  })

  it('reports every scan of the image and the smoke test, even when an earlier one fails', () => {
    const image = steps('image')
    const first = image.findIndex(step => step.includes(TRIVY))
    expect(first).toBeGreaterThan(0)
    const after = image.slice(first + 1)
    expect(after.some(step => step.includes('deploy-smoke.mjs'))).toBe(true)
    // `!cancelled()`, not `always()`: a cancelled run stops; a failed step still fails the job.
    for (const step of after) expect(step, step.split('\n')[0]).toMatch(/^\s+if: \$\{\{ !cancelled\(\) \}\}$/m)
  })
})
