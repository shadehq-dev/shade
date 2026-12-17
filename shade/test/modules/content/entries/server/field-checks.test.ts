import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { moduleOfContext, type ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { ShadeError } from '../../../../../kernel/errors.ts'
import { defineModule, type ShadeModule } from '../../../../../kernel/modules/define.ts'
import { validateModule } from '../../../../../kernel/modules/loader.ts'
import { setInstalledModuleSwitch } from '../../../../../kernel/modules/switch.ts'
import { CARDS, loadEntryProbe, probeCards, probeCollections, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { cardCheck } from '../../../../testing/fixtures/modules/entry-probe/server/cards.ts'
import { contentCheck } from '../../../../testing/fixtures/modules/entry-probe/server/content.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { createLocalFiles } from '../../../../../modules/media/media/server/files/index.ts'
import { createEntry, getEntry, getPublicEntry, publishEntry, restoreEntryVersion, saveEntry } from '../../../../../modules/content/entries/server/collections.ts'
import { registerFieldCheck, runFieldCheck, unregisterFieldChecks, type FieldCheck, type FieldCheckContext } from '../../../../../modules/content/entries/server/field-checks.ts'
import { scopeOf } from '../../../../../kernel/data/scoped.ts'
import type { FieldDescriptor } from '../../../../../modules/content/fields/index.ts'
import type { CollectionConfig } from '../../../../../modules/content/entries/shared/index.ts'
import { log } from '../../../../../kernel/log.ts'
import { trace } from '../../../../../kernel/trace.ts'
import { asTestContext } from '../../../../../test/testing/context.ts'

/*
 * json fields (decision 0008): the module that registers a field's check (`fieldChecks`) decides its value at every
 * create, save, restore and publish, and core stores the value it gives back. Its issues refuse the save, and so does a
 * check no module registers or whose module is off (deny by default). The fixture's check is `entry-probe:card`.
 */

describe('the fieldChecks part (static)', () => {
  const plugin = (extra: Record<string, unknown>) => ({ ...defineModule({ name: 'checker', version: '0.1.0', shade: '*', description: 'Test only' }), ...extra })

  it('takes checks with a camelCase name, each { check, empty, changes? }', () => {
    expect(() => validateModule(plugin({ fieldChecks: { card: cardCheck } }))).not.toThrow()
    expect(() => validateModule(plugin({ fieldChecks: { 'Bad-name': cardCheck } }))).toThrow('field check "Bad-name" must have a camelCase name')
    expect(() => validateModule(plugin({ fieldChecks: { card: { check: cardCheck.check } } }))).toThrow('field check "card" must be { check(value, context, stored), empty() }')
    expect(() => validateModule(plugin({ fieldChecks: { card: { ...cardCheck, changes: 'lists' } } }))).toThrow('field check "card": changes must be a function (before, after, { locale })')
  })

  it('gives an item template and the visual editor a json field the module checks itself', () => {
    const fields = [{ kind: 'text', name: 'templateFor', label: 'For' }, { kind: 'slug', name: 'itemPath', label: 'Path' }] as const
    const pages = (extra: readonly FieldDescriptor[]): CollectionConfig => ({ slug: 'checker-pages', labels: { singular: 'Page', plural: 'Pages' }, fields: [...fields, ...extra], templates: { collection: 'templateFor', path: 'itemPath' }, admin: { editor: 'visual' } })
    const withPages = (extra: readonly FieldDescriptor[]) => plugin({ fieldChecks: { card: cardCheck }, collections: [pages(extra)], db: { tables: {}, collectionTables: { 'checker-pages': {} } } })
    expect(() => validateModule(withPages([{ kind: 'json', name: 'content', label: 'Content', check: 'checker:card' }]))).not.toThrow()
    for (const extra of [[], [{ kind: 'json', name: 'content', label: 'Content', check: 'elsewhere:card' }]] as FieldDescriptor[][]) {
      expect(() => validateModule(withPages(extra))).toThrow('collection "checker-pages": templates need a json field checked by one of the module\'s own fieldChecks')
      expect(() => validateModule(withPages(extra))).toThrow('the visual editor needs a json field checked by one of the module\'s own fieldChecks')
    }
  })

  it('refuses a json field in settings: only collections run its check', () => {
    const json: FieldDescriptor = { kind: 'json', name: 'layout', label: 'Layout', check: 'checker:card' }
    expect(() => validateModule(plugin({ fieldChecks: { card: cardCheck }, settings: { fields: [{ kind: 'group', name: 'look', label: 'Look', fields: [json] }] } })))
      .toThrow('settings may not hold a json field: only collections run its check')
    expect(() => validateModule(plugin({ dataSources: [{ name: 'checker.items', label: 'Items', parameters: [json], resolve: async () => [] }] })))
      .toThrow('data source "checker.items": its parameters may not hold a json field')
  })
})

describe('json fields', () => {
  let test: TestDatabase
  /** Every run of the check: where, as which module, and what `stored()` read. */
  const runs: { stage: FieldCheckContext['stage'], mode: FieldCheckContext['mode'], path: string, entryId: string | null, plugin: string | null, stored: unknown, title: unknown }[] = []
  const recording: FieldCheck = {
    check: async (value, context, stored) => {
      runs.push({ stage: context.stage, mode: context.mode, path: context.path, entryId: context.entryId, plugin: moduleOfContext(context.ctx), stored: await stored(), title: context.data.title })
      return cardCheck.check(value, context, stored)
    },
    empty: cardCheck.empty
  }

  afterAll(() => resetEntryProbe())
  beforeEach(async () => {
    runs.length = 0
    test = await createTestDatabase()
    await loadEntryProbe(test, { extend: { fieldChecks: { card: recording, content: contentCheck } } })
  })
  afterEach(async () => {
    await test.drop()
  })

  const admin = (): ServiceContext => asTestContext({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    files: createLocalFiles({ root: '.', publicBaseUrl: 'https://admin.example.org/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} }
  })

  /** Loads the fixture with its cards collection replaced (in its manifest too), checked by `recording`, and `plugins`. */
  const loadWithCards = (cards: CollectionConfig, plugins: readonly ShadeModule[] = []) =>
    loadEntryProbe(test, { collections: [cards], plugins, extend: { fieldChecks: { card: recording, content: contentCheck }, collections: probeCollections.map(collection => (collection.slug === CARDS ? cards : collection)) } })

  /** The issues of a refused write. */
  const refused = async (write: Promise<unknown>) => {
    try {
      await write
    } catch (error) {
      expect(error).toBeInstanceOf(ShadeError)
      expect((error as ShadeError).code).toBe('VALIDATION')
      return (error as ShadeError).issues ?? []
    }
    throw new Error('The write was not refused')
  }

  it('stores what the check gives back: normalised, the empty value for none, in a repeater too', async () => {
    const created = await createEntry(admin(), CARDS, { data: { title: 'Eerste', card: { label: '  Hallo  ', extra: 'weg' }, extras: [{ card: null }, { card: { label: 'Twee', size: 2 } }] } })
    expect(created.data.card).toEqual({ label: 'Hallo', size: 1 })
    expect(created.data.extras).toMatchObject([{ card: { label: '', size: 1 } }, { card: { label: 'Twee', size: 2 } }])
    expect((await getEntry(admin(), CARDS, created.id)).data.card).toEqual({ label: 'Hallo', size: 1 })
    // Each value is checked where it stands, as the module's own code, for a new entry with nothing stored, with the
    // entry's other values.
    expect(runs.map(run => run.path)).toEqual(['data.card', 'data.extras.0.card', 'data.extras.1.card'])
    expect(runs[0]).toEqual({ stage: 'save', mode: 'draft', path: 'data.card', entryId: null, plugin: 'entry-probe', stored: undefined, title: 'Eerste' })

    const empty = await createEntry(admin(), CARDS, { data: { title: 'Leeg' } })
    expect(empty.data.card).toEqual({ label: '', size: 1 })
  })

  it('refuses a value the check finds issues in, with their paths under the field', async () => {
    expect(await refused(createEntry(admin(), CARDS, { data: { title: 'Fout', card: { label: 'Groot', size: 9 } } })))
      .toEqual([{ path: 'data.card.size', message: 'A size is 1, 2 or 3' }])
    expect(await refused(createEntry(admin(), CARDS, { data: { title: 'Fout', extras: [{ card: 'geen kaart' }] } })))
      .toEqual([{ path: 'data.extras.0.card', message: 'A card is { label, size }' }])
  })

  it('gives the check what is stored on a save, and runs it again on restore and publish', async () => {
    const created = await createEntry(admin(), CARDS, { data: { title: 'Kaart', card: { label: '' } } })
    const saved = await saveEntry(admin(), CARDS, created.id, { data: { title: 'Kaart', card: { label: ' Nieuw ', size: 3 } }, baseVersionId: created.meta.latestVersionId })
    expect(saved.data.card).toEqual({ label: 'Nieuw', size: 3 })
    expect(runs.at(-1)).toMatchObject({ stage: 'save', entryId: created.id, stored: { label: '', size: 1 } })

    // A draft with an empty label is kept; publishing it is refused by the check, in publish mode.
    runs.length = 0
    const restored = await restoreEntryVersion(admin(), CARDS, created.id, created.meta.latestVersionId!, { baseVersionId: saved.meta.latestVersionId })
    expect(restored.data.card).toEqual({ label: '', size: 1 })
    expect(runs[0]).toMatchObject({ stage: 'save', mode: 'draft', path: 'data.card', stored: { label: 'Nieuw', size: 3 } })
    runs.length = 0
    expect(await refused(publishEntry(admin(), CARDS, created.id, {}))).toEqual([{ path: 'data.card.label', message: 'A card needs a label' }])
    expect(runs[0]).toMatchObject({ stage: 'publish', mode: 'publish', stored: undefined })

    const fixed = await saveEntry(admin(), CARDS, created.id, { data: { title: 'Kaart', card: { label: 'Klaar' } }, baseVersionId: restored.meta.latestVersionId })
    await publishEntry(admin(), CARDS, created.id, {})
    expect((await getPublicEntry(admin(), CARDS, created.id)).data.card).toEqual({ label: 'Klaar', size: 1 })
    expect(fixed.data.card).toEqual({ label: 'Klaar', size: 1 })
  })

  it('finds media inside the value: a picture that doesn\'t exist is refused', async () => {
    const issues = await refused(createEntry(admin(), CARDS, { data: { title: 'Foto', card: { label: 'Foto', image: { mediaId: '00000000-0000-4000-8000-000000000000' } } } }))
    expect(issues.map(issue => issue.path)).toEqual(['data.card.image'])
  })

  it('refuses a field whose check no plugin registers', async () => {
    const unknown = { ...probeCards, fields: probeCards.fields.map(field => (field.kind === 'json' ? { ...field, check: 'elsewhere:card' } : field)) }
    await loadWithCards(unknown)
    expect(await refused(createEntry(admin(), CARDS, { data: { title: 'Weg', card: { label: 'X' } } })))
      .toEqual([{ path: 'data.card', message: 'No plugin checks this field (elsewhere:card): it can\'t be saved until the module is installed', key: 'entries.errors.fieldCheckMissing', params: { check: 'elsewhere:card' } }])
    expect(runs).toEqual([])
  })

  it('refuses a field whose check is a module\'s that is switched off', async () => {
    const checker = { ...defineModule({ name: 'card-checker', version: '0.1.0', shade: '*', description: 'Test only' }), fieldChecks: { card: recording } }
    const other = { ...probeCards, fields: probeCards.fields.filter(field => field.kind !== 'repeater').map(field => (field.kind === 'json' ? { ...field, check: 'card-checker:card' } : field)) }
    await loadWithCards(other, [checker])
    expect((await createEntry(admin(), CARDS, { data: { title: 'Aan', card: { label: ' Aan ' } } })).data.card).toEqual({ label: 'Aan', size: 1 })
    expect(runs.at(-1)?.plugin).toBe('card-checker')

    setInstalledModuleSwitch(['entry-probe', 'card-checker'], ['entry-probe'])
    runs.length = 0
    expect(await refused(createEntry(admin(), CARDS, { data: { title: 'Uit', card: { label: 'Uit' } } })))
      .toEqual([{ path: 'data.card', message: 'The card-checker module checks this field and is switched off: switch it on to save', key: 'entries.errors.fieldCheckOff', params: { plugin: 'card-checker' } }])
    expect(runs).toEqual([])
  })

  it('refuses to load a collection naming a check of its own plugin that it doesn\'t have', async () => {
    const typo = { ...probeCards, fields: probeCards.fields.map(field => (field.kind === 'json' ? { ...field, check: 'entry-probe:crad' } : field)) }
    await expect(loadWithCards(typo)).rejects.toThrow('names the check "entry-probe:crad", which its fieldChecks don\'t have')
  })

  it('runs the check of a module on a handle scoped to the module, not to the part that saves', async () => {
    let owner: string | undefined
    registerFieldCheck('entry-probe', 'owner', { ...cardCheck, check: async (value, context) => {
      owner = scopeOf(context.db)?.owner
      return { value, issues: [] }
    } })
    try {
      const answer = await runFieldCheck('entry-probe:owner', null, { ctx: admin(), db: test.db, collection: CARDS, entryId: null, data: {}, path: 'card', stage: 'save', mode: 'save' } as unknown as FieldCheckContext, async () => null)
      expect(answer.ok).toBe(true)
      expect(owner).toBe('package:entry-probe')
    } finally {
      unregisterFieldChecks(['entry-probe:owner'])
    }
  })
})
