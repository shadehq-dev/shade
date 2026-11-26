import { describe, expect, it } from 'vitest'
import { forbidden } from '@shadestack/core/services'
import { runExport, type ExportDeps } from '../../src/console/export.ts'

/* `node console/export.mjs --content --out <file>|-` (decision 0007 point 11.12): content and settings, no people. */
describe('the export command', () => {
  const parts = { files: 6, collections: 2, entries: 14, media: 3, missingMedia: 0, plugins: ['website'] }

  function deps(options: { leftOut?: string[], error?: Error } = {}) {
    const out: string[] = []
    const written: string[] = []
    let started = 0
    const real: ExportDeps = {
      plugins: async () => ({ leftOut: options.leftOut ?? [] }),
      start: async () => {
        started++
        if (options.error) throw options.error
        return { filename: 'x.tar', bytes: 2_097_152, parts, body: (async function* () {})() }
      },
      write: async (_body, to) => void written.push(to),
      out: line => void out.push(line)
    }
    return { real, out, written, started: () => started }
  }

  it('writes the content export where --out says, and says what is in it', async () => {
    const run = deps()
    expect(await runExport(['--content', '--out', '-'], run.real)).toBe(0)
    expect(run.written).toEqual(['-'])
    expect(run.out).toEqual(['Exported 14 entries in 2 collections, 3 media items and the settings of 1 plugins: 2.0 MB.'])
  })

  it('refuses without --content (the whole instance is the admin\'s) or --out, with the usage', async () => {
    for (const argv of [[], ['--out', 'a.tar'], ['--content'], ['--content', '--out', 'a.tar', '--accounts'], ['--content', '--out', 'a.tar', 'extra']]) {
      const run = deps()
      expect(await runExport(argv, run.real), argv.join(' ')).toBe(1)
      expect(run.out[0]).toMatch(/^usage: export --content --out <file>/)
      expect(run.started()).toBe(0)
    }
  })

  it('refuses when a plugin could not be loaded: its collections would be missing', async () => {
    const run = deps({ leftOut: ['website'] })
    expect(await runExport(['--content', '--out', 'a.tar'], run.real)).toBe(1)
    expect(run.out[0]).toMatch(/^Not exported: website could not be loaded/)
    expect(run.started()).toBe(0)
  })

  it('says what the service refused', async () => {
    const run = deps({ error: forbidden({ key: 'common.errors.forbidden' }, 'Not yours') })
    expect(await runExport(['--content', '--out', 'a.tar'], run.real)).toBe(1)
    expect(run.out).toEqual(['FORBIDDEN: Not yours'])
  })
})
