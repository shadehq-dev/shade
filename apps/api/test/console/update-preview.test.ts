import { describe, expect, it } from 'vitest'
import type { ReleaseFile, UpdatePreview } from '@shadestack/core/schema'
import { previewLines, runUpdatePreview, type UpdatePreviewDeps } from '../../src/console/update-preview.ts'

/*
 * `update-preview` (decision 0004 point 6, batch UP1): the update preview from the command line, from a release file or
 * this image's own, and writing this image's release file for a release.
 */

const own: ReleaseFile = { format: 1, shade: '0.2.0', migrations: [], steps: [] }
const plan = (over: Partial<UpdatePreview> = {}): UpdatePreview => ({
  from: '0.1.0',
  to: '0.2.0',
  direction: 'newer',
  steps: [{ version: '0.2.0', text: 'Set SHADE_NEXT.', modules: [] }],
  migrations: [{ tag: '0035_next', note: 'A column `next`' }],
  modules: [],
  openDataMigrations: [],
  blocking: [],
  ready: true,
  ...over
})

const deps = (over: Partial<UpdatePreviewDeps> = {}) => {
  const lines: string[] = []
  const written: Record<string, string> = {}
  const planned: ReleaseFile[] = []
  const all: UpdatePreviewDeps = {
    ownRelease: async () => own,
    read: async () => JSON.stringify({ ...own, shade: '0.3.0' }),
    write: async (path, text) => {
      written[path] = text
    },
    plan: async (file) => {
      planned.push(file)
      return plan({ to: file.shade })
    },
    out: line => lines.push(line),
    ...over
  }
  return { all, lines, written, planned }
}

describe('update-preview', () => {
  it('previews this image\'s own release without a file, and exits 0 when ready', async () => {
    const run = deps()
    expect(await runUpdatePreview([], run.all)).toBe(0)
    expect(run.planned.map(file => file.shade)).toEqual(['0.2.0'])
    expect(run.lines).toContain('SHADE 0.1.0 to 0.2.0')
    expect(run.lines).toContain('  0.2.0: Set SHADE_NEXT.')
    expect(run.lines).toContain('  0035_next: A column `next`')
  })

  it('previews a release file given, as JSON with --json, and exits 2 when a plugin would be left out', async () => {
    const run = deps({ plan: async file => plan({ to: file.shade, ready: false, modules: [{ name: 'shop', version: '1.0.0', problem: 'works with SHADE ^0.1.0, not 0.3.0' }] }) })
    expect(await runUpdatePreview(['shade-0.3.0.release.json', '--json'], run.all)).toBe(2)
    expect(JSON.parse(run.lines.join('\n'))).toMatchObject({ to: '0.3.0', ready: false })
  })

  it('refuses a file that is no release file, and wrong usage', async () => {
    const run = deps({ read: async () => '{ "format": 9 }' })
    expect(await runUpdatePreview(['other.json'], run.all)).toBe(1)
    expect(run.lines[0]).toMatch(/^VALIDATION/)
    expect(run.planned).toEqual([])
    const usage = deps()
    expect(await runUpdatePreview(['a.json', 'b.json'], usage.all)).toBe(1)
    expect(await runUpdatePreview(['--write', 'x.json', 'a.json'], usage.all)).toBe(1)
    expect(usage.lines.every(line => line.startsWith('usage:'))).toBe(true)
  })

  it('writes this image\'s release file with --write, without the database', async () => {
    const run = deps({ plan: async () => {
      throw new Error('no database')
    } })
    expect(await runUpdatePreview(['--write', 'shade-0.2.0.release.json'], run.all)).toBe(0)
    expect(JSON.parse(run.written['shade-0.2.0.release.json']!)).toEqual(own)
  })

  it('says when the release is this version or an older one, and what is open', () => {
    expect(previewLines(plan({ direction: 'same' }))).toContain('This instance runs this version already.')
    const older = previewLines(plan({ direction: 'older', ready: false, openDataMigrations: [{ id: 'core:fill', version: 1, state: null }], blocking: [{ module: 'shop', version: '2.0.0', problem: 'needs shop:prices done' }] }))
    expect(older.some(line => line.startsWith('This release is older'))).toBe(true)
    expect(older).toContain('  core:fill (version 1, not started)')
    expect(older).toContain('  shop 2.0.0: needs shop:prices done')
    expect(older.at(-1)).toMatch(/^Not ready/)
  })
})
