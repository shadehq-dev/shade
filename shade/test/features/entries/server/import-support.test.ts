import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../exports/tables-all.ts'
import type { FieldDescriptor } from '../../../../fields/index.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import type { Actor } from '../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { createEntry, deleteEntry, saveEntry } from '../../../../features/entries/server/collections.ts'
import { entryTitle, fieldFromText, fieldToText, findEntriesBySlug, getEntryText, roomForEntries } from '../../../../features/entries/server/import-support.ts'
import { setLimits } from '../../../../features/limits/server/index.ts'
import { loadEntryProbe, POSTS, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'

// What the import plugin needs of the entry engine (decision 0005 point 15; batch E5).

describe('a cell\'s text and back (decision 0005 point 15.1)', () => {
  const cases: [FieldDescriptor, unknown, string][] = [
    [{ kind: 'text', name: 'a', label: 'A' }, 'Fietsen, "snel"', 'Fietsen, "snel"'],
    [{ kind: 'number', name: 'a', label: 'A', decimals: 2 }, 12.5, '12.5'],
    [{ kind: 'money', name: 'a', label: 'A' }, 1250, '12.50'],
    [{ kind: 'money', name: 'a', label: 'A' }, 5, '0.05'],
    [{ kind: 'toggle', name: 'a', label: 'A' }, true, 'true'],
    [{ kind: 'toggle', name: 'a', label: 'A' }, false, 'false'],
    [{ kind: 'date', name: 'a', label: 'A' }, '2026-11-18', '2026-11-18'],
    [{ kind: 'image', name: 'a', label: 'A' }, { mediaId: '00000000-0000-4000-8000-000000000001' }, '00000000-0000-4000-8000-000000000001'],
    [{ kind: 'relation', name: 'a', label: 'A', to: 'x' }, '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000002']
  ]

  it('writes each value as the import reads it back', () => {
    for (const [descriptor, value, text] of cases) {
      expect(fieldToText(descriptor)!(value), JSON.stringify(descriptor)).toBe(text)
      expect(fieldFromText(descriptor)!(text), JSON.stringify(descriptor)).toEqual(value)
    }
  })

  it('writes exactly the fields it reads: none for one a cell can\'t hold', () => {
    const nested: FieldDescriptor[] = [{ kind: 'richtext', name: 'a', label: 'A' }, { kind: 'relation', name: 'a', label: 'A', to: 'x', many: true }, { kind: 'group', name: 'a', label: 'A', fields: [] }]
    for (const descriptor of nested) {
      expect(fieldToText(descriptor), descriptor.kind).toBeNull()
      expect(fieldFromText(descriptor), descriptor.kind).toBeNull()
    }
  })
})

describe('entries by slug, one language\'s text and the room left (decision 0005 point 15)', () => {
  let test: TestDatabase
  let editor: Actor

  afterAll(() => resetEntryProbe())
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db)
    await test.db.insert(tables.settings).values({
      id: 1,
      values: { siteName: 'Site', siteUrl: 'https://example.org', languages: { default: 'nl', others: [{ code: 'en', visible: true }] }, defaultSeo: { titleTemplate: '%s' } } as never
    })
    const [eva] = await test.db.insert(tables.teamMembers).values({ email: 'eva@example.org', name: 'Eva', role: 'editor' }).returning()
    editor = { id: eva!.id, role: 'editor', name: 'Eva' }
  })
  afterEach(async () => {
    setLimits()
    await test.drop()
  })

  const as = (actor: ServiceContext['actor'] = editor): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor,
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} }
  })

  it('finds entries by slug outside the trash, a language\'s slugs first, and refuses one who may not read', async () => {
    const fietsen = await createEntry(as(), POSTS, { data: { title: 'Fietsen', slug: 'fietsen', excerpt: 'Op de fiets' } })
    await saveEntry(as(), POSTS, fietsen.id, { data: { title: 'Cycling', slug: 'cycling', excerpt: 'By bike' }, locale: 'en', baseVersionId: fietsen.meta.latestVersionId })
    const weg = await createEntry(as(), POSTS, { data: { title: 'Weg', slug: 'weg' } })
    await deleteEntry(as(), POSTS, weg.id)

    expect(await findEntriesBySlug(as(), POSTS, ['fietsen', 'weg', 'nergens'])).toEqual(new Map([['fietsen', [fietsen.id]]]))
    expect(await findEntriesBySlug(as(), POSTS, ['cycling', 'fietsen'], { locale: 'en' })).toEqual(new Map([['cycling', [fietsen.id]], ['fietsen', [fietsen.id]]]))
    await expect(findEntriesBySlug(as(null), POSTS, ['fietsen'])).rejects.toMatchObject({ code: 'UNAUTHORIZED' })

    expect(await getEntryText(as(), POSTS, fietsen.id, 'en')).toMatchObject({ title: 'Cycling', excerpt: 'By bike' })
    expect(await getEntryText(as(), POSTS, weg.id, 'en')).toEqual({})
    expect(entryTitle(POSTS, { title: 'Fietsen' })).toBe('Fietsen')
  })

  it('says how many new entries the entries limit leaves room for, and the refusal past it', async () => {
    await createEntry(as(), POSTS, { data: { title: 'Een', slug: 'een' } })
    expect(await roomForEntries(as(), 5)).toEqual({ room: 5, refusal: null })
    setLimits({ entries: 3 })
    const { room, refusal } = await roomForEntries(as(), 5)
    expect(room).toBe(2)
    expect(refusal).toMatchObject({ key: 'limits.errors.entries' })
  })
})
