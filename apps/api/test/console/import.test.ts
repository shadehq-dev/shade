import { describe, expect, it } from 'vitest'
import { conflict, type ContentImportResult } from '@shadestack/core/services'
import { runImport, type ImportDeps } from '../../src/console/import.ts'

/* `node console/import.mjs --content <file>` (decision 0003 point 11.12): a content export into an empty instance. */
describe('the import command', () => {
  const loaded: ContentImportResult = { collections: 3, entries: 12, media: 2, settingsLeft: ['user-accounts: Set up email first'], pluginsOn: ['website'] }

  function deps(options: { leftOut?: string[], error?: Error } = {}) {
    const out: string[] = []
    const files: string[] = []
    const real: ImportDeps = {
      plugins: async () => ({ leftOut: options.leftOut ?? [] }),
      load: async (file) => {
        files.push(file)
        if (options.error) throw options.error
        return loaded
      },
      out: line => void out.push(line)
    }
    return { real, out, files }
  }

  it('loads the file and says what it loaded, what it left and what is still to do', async () => {
    const run = deps()
    expect(await runImport(['--content', 'content.tar'], run.real)).toBe(0)
    expect(run.files).toEqual(['content.tar'])
    expect(run.out).toEqual([
      'Loaded 12 entries in 3 collections and 2 media items, with the settings.',
      'Left as it was: user-accounts: Set up email first',
      'On in the export, off here until you switch them on: website.',
      'Secrets are not in an export: set the SMTP password, payment keys and plugins\' secret settings again. Then build the site.'
    ])
  })

  it('refuses without --content or a file, with the usage', async () => {
    for (const argv of [[], ['content.tar'], ['--content'], ['--content', 'a.tar', 'b.tar'], ['--content', 'a.tar', '--replace']]) {
      const run = deps()
      expect(await runImport(argv, run.real), argv.join(' ')).toBe(1)
      expect(run.out).toEqual(['usage: import --content <file>'])
      expect(run.files).toEqual([])
    }
  })

  it('refuses when a plugin is missing, and says what the service refused', async () => {
    const missing = deps({ leftOut: ['website'] })
    expect(await runImport(['--content', 'a.tar'], missing.real)).toBe(1)
    expect(missing.out[0]).toMatch(/^Not imported: website could not be loaded/)
    expect(missing.files).toEqual([])
    const full = deps({ error: conflict('Not imported: this instance is not empty') })
    expect(await runImport(['--content', 'a.tar'], full.real)).toBe(1)
    expect(full.out).toEqual(['CONFLICT: Not imported: this instance is not empty'])
  })
})
