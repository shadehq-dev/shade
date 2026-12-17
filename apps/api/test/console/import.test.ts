import { describe, expect, it } from 'vitest'
import { conflict, type ContentImportResult } from '@shadestack/core/services'
import { CACHES_CLEARED, cachesNotCleared } from '../../src/console/caches.ts'
import { runImport, type ImportDeps } from '../../src/console/import.ts'

/* `node console/import.mjs --content <file>` (decision 0007 point 11.12): a content export into an empty instance. */
describe('the import command', () => {
  const loaded: ContentImportResult = { collections: 3, entries: 12, media: 2, entities: 1, entityRows: 7, settingsLeft: ['accounts: Set up email first'], modulesOn: ['website'] }

  function deps(options: { leftOut?: string[], error?: Error, redisAnswers?: boolean } = {}) {
    const out: string[] = []
    const files: string[] = []
    const cleared: boolean[] = []
    const real: ImportDeps = {
      plugins: async () => ({ leftOut: options.leftOut ?? [] }),
      load: async (file) => {
        files.push(file)
        if (options.error) throw options.error
        return loaded
      },
      clearCaches: async () => {
        cleared.push(options.redisAnswers ?? true)
        return options.redisAnswers ?? true
      },
      out: line => void out.push(line)
    }
    return { real, out, files, cleared }
  }

  it('loads the file and says what it loaded, what it left and what is still to do', async () => {
    const run = deps()
    expect(await runImport(['--content', 'content.tar'], run.real)).toBe(0)
    expect(run.files).toEqual(['content.tar'])
    expect(run.out).toEqual([
      'Loaded 12 entries in 3 collections, 2 media items and 7 entity rows in 1 entity file, with the settings.',
      CACHES_CLEARED,
      'Left as it was: accounts: Set up email first',
      'On in the export, off here until you switch them on: website.',
      'Secrets are not in an export: set the SMTP password and modules\' secret settings (a payment key among them) again. Then build the site.'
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

  it('refuses when a module is missing, and says what the service refused', async () => {
    const missing = deps({ leftOut: ['website'] })
    expect(await runImport(['--content', 'a.tar'], missing.real)).toBe(1)
    expect(missing.out[0]).toMatch(/^Not imported: website could not be loaded/)
    expect(missing.files).toEqual([])
    const full = deps({ error: conflict('Not imported: this instance is not empty') })
    expect(await runImport(['--content', 'a.tar'], full.real)).toBe(1)
    expect(full.out).toEqual(['CONFLICT: Not imported: this instance is not empty'])
    // Nothing was loaded, so nothing is cleared.
    expect([...missing.cleared, ...full.cleared]).toEqual([])
  })

  it('clears every module\'s cached values once loaded, and says so plainly when Redis could not be reached', async () => {
    const run = deps({ redisAnswers: false })
    expect(await runImport(['--content', 'content.tar'], run.real)).toBe(0)
    expect(run.cleared).toEqual([false])
    expect(run.out[1]).toBe(cachesNotCleared('import'))
  })
})
