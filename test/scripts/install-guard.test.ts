import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { installProblem, listsPackage, workspaceAbove } from '../../scripts/install-guard.mjs'

const workspace = resolve('/work/shade-workspace')
const shade = resolve(workspace, 'shade')
const WORKSPACE_FILE = 'packages:\n  - shade\n  - shade/apps/*\n  - site\n'
const inWorkspace = (file: string) => (file === resolve(workspace, 'pnpm-workspace.yaml') ? WORKSPACE_FILE : null)

describe('the install guard (scripts/install-guard.mjs, .pnpmfile.cjs)', () => {
  it('refuses an install started inside shade/ when the workspace above lists it', () => {
    expect(installProblem(shade, shade, inWorkspace)).toContain('install there (cd .. && pnpm install), not inside shade/')
    expect(installProblem(shade, resolve(shade, 'apps/admin'), inWorkspace)).toContain('not inside shade/')
  })

  it('lets the workspace\'s own install run it', () => {
    expect(installProblem(shade, workspace, inWorkspace)).toBeNull()
    expect(installProblem(shade, resolve(workspace, 'site'), inWorkspace)).toBeNull()
  })

  it('lets a SHADE checkout on its own install, in CI too', () => {
    expect(installProblem(shade, shade, () => null)).toBeNull()
    // A folder above with a workspace of its own that does not list this checkout.
    expect(installProblem(shade, shade, file => (file === resolve(workspace, 'pnpm-workspace.yaml') ? 'packages:\n  - other\n  - shade-docs\n' : null))).toBeNull()
  })

  it('finds the workspace above for .pnpmfile.cjs, which then skips the install before a script and refuses an install', () => {
    expect(workspaceAbove(shade, inWorkspace)).toBe(workspace)
    expect(workspaceAbove(shade, () => null)).toBeNull()
    expect(workspaceAbove(shade, file => (file === resolve(workspace, 'pnpm-workspace.yaml') ? 'packages:\n  - shade-docs\n' : null))).toBeNull()
  })

  it('reads a package in the list, quoted or not, and nothing longer', () => {
    expect(listsPackage(WORKSPACE_FILE, 'shade')).toBe(true)
    expect(listsPackage('packages:\n  - \'shade\'\n', 'shade')).toBe(true)
    expect(listsPackage('packages:\n  - shade/apps/*\n  - shade-docs\n', 'shade')).toBe(false)
  })
})
