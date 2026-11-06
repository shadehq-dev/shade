import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context'
import * as tables from '../../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing'
import { ShadeError } from '../../../../kernel/errors'
import { noopHooks } from '../../../../kernel/hooks'
import { loadEntryProbe, resetEntryProbe, SECTIONS } from '../../../testing/fixtures/plugins/entry-probe/testing'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit'
import { createLocalFiles } from '../../../../features/media/server/files'
import { createEntry, getEntry, getPublicEntry, publishEntry, saveEntry } from '../../../../features/entries/server/collections'
import { registerActions, setCustomRoles, unregisterActions } from '../../../../kernel/permissions'
import { registerTreeComponents, registerTreeEmbeds, registerTreeRoles, unregisterTreeComponents, unregisterTreeEmbeds, unregisterTreeRoles } from '../../../../features/entries/server/tree-components'
// Registers what published forms take, for `sendForm` (C5c).
import '../../../../features/forms/server'

/*
 * A tree field (editor plan C3): elements and text, checked by `validateTree` with the site's languages when saved,
 * stored and published as it was checked. Components and embeds are refused unless the collection's owner gives its
 * components and names who may embed (C5); bindings
 * read what data registers (`treeTypes`: the entry's own fields, the site and the sources' items, tested with the data
 * sources).
 */
describe.skipIf(!TEST_DATABASE_URL)('tree fields', () => {
  let test: TestDatabase

  afterAll(() => {
    resetEntryProbe()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db)
    await test.db.insert(tables.settings).values({
      id: 1,
      values: { siteName: 'Site', siteUrl: 'https://example.org', languages: { default: 'nl', others: [{ code: 'en', visible: true }] }, defaultSeo: { titleTemplate: '%s' } } as never
    })
  })
  afterEach(async () => {
    await test.drop()
  })

  const admin = (): ServiceContext => ({
    db: test.db,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    files: createLocalFiles({ root: '.', publicBaseUrl: 'https://admin.example.org/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })

  const text = (id: string, value: Record<string, string>) => ({ id, type: 'text', value: { kind: 'literal', value } })
  const body = (...nodes: unknown[]) => ({ version: 2, nodes })
  const section = body({
    id: 'intro',
    type: 'element',
    tag: 'section',
    classes: ['intro'],
    children: [
      { id: 'heading', type: 'element', tag: 'h2', children: [text('heading-text', { nl: 'Welkom', en: 'Welcome' })] },
      { id: 'more', type: 'element', tag: 'a', attributes: { href: { kind: 'literal', value: '/contact' } }, children: [text('more-text', { nl: 'Contact' })] }
    ]
  })

  /** The issues of a refused save, as `{ path, message }`. */
  const refused = async (value: unknown) => {
    try {
      await createEntry(admin(), SECTIONS, { data: { title: 'Intro', body: value } })
    } catch (error) {
      expect(error).toBeInstanceOf(ShadeError)
      return (error as ShadeError).issues ?? []
    }
    throw new Error('saved')
  }

  it('saves elements and text in the site\'s languages, and publishes the tree as it was checked', async () => {
    const created = await createEntry(admin(), SECTIONS, { data: { title: 'Intro', body: section } })
    expect((await getEntry(admin(), SECTIONS, created.id)).data.body).toEqual(section)

    const changed = body({ id: 'quote', type: 'element', tag: 'blockquote', children: [text('quote-text', { nl: 'Goed gedaan' })] })
    await saveEntry(admin(), SECTIONS, created.id, { data: { title: 'Intro', body: changed }, baseVersionId: created.meta.latestVersionId })
    await publishEntry(admin(), SECTIONS, created.id, {})
    expect((await getPublicEntry(admin(), SECTIONS, created.id)).data.body).toEqual(changed)
  })

  it('starts empty, and a tree with nothing in it is a tree', async () => {
    const created = await createEntry(admin(), SECTIONS, { data: { title: 'Empty' } })
    expect(created.data.body).toEqual(body())
  })

  it('refuses text without the default language, or in a language the site doesn\'t have', async () => {
    expect(await refused(body(text('t', { en: 'Welcome' })))).toEqual([expect.objectContaining({ path: expect.stringMatching(/^data\.body\.nodes\.0/) })])
    expect((await refused(body(text('t', { nl: 'Welkom', de: 'Willkommen' }))))[0]!.path).toMatch(/^data\.body\.nodes\.0/)
  })

  it('refuses what a page built from elements can\'t hold: scripts, and components and embeds without their owner\'s rules, and bindings to what isn\'t there', async () => {
    const script = body({ id: 's', type: 'element', tag: 'script', children: [] })
    const component = body({ id: 'c', type: 'component', component: 'hero', props: {} })
    const embed = body({ id: 'e', type: 'embed', html: '<b>Hi</b>' })
    const binding = body({ id: 'b', type: 'text', value: { kind: 'binding', expression: { type: 'path', root: 'entry', keys: ['price'] } } })
    for (const tree of [script, component, embed, binding]) expect((await refused(tree)).length).toBeGreaterThan(0)
  })

  it('takes component instances only from the components its collection\'s owner gives, checked against them (C5)', async () => {
    const card = body({ id: 'c', type: 'component', component: 'card', props: { title: { kind: 'literal', value: { nl: 'Touw' } } } })
    expect((await refused(card)).length).toBeGreaterThan(0)
    registerTreeComponents(SECTIONS, async () => name => (name === 'card' ? { props: { title: { type: 'text', required: true } }, slots: {} } : undefined))
    try {
      const created = await createEntry(admin(), SECTIONS, { data: { title: 'Kaart', body: card } })
      expect((await getEntry(admin(), SECTIONS, created.id)).data.body).toEqual(card)
      // A property the component doesn't have, a required one missing, a component the library doesn't have.
      expect(await refused(body({ id: 'c', type: 'component', component: 'card', props: { title: { kind: 'literal', value: { nl: 'Touw' } }, price: { kind: 'literal', value: 3 } } }))).not.toEqual([])
      expect(await refused(body({ id: 'c', type: 'component', component: 'card', props: {} }))).not.toEqual([])
      expect(await refused(body({ id: 'c', type: 'component', component: 'hero', props: {} }))).not.toEqual([])
    } finally {
      unregisterTreeComponents(SECTIONS)
    }
  })

  it('takes embeds only for whoever holds the action its collection names; others keep them as they are (C5)', async () => {
    const editor = (): ServiceContext => ({ ...admin(), actor: { id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Editor' } })
    const paragraph = (words: string) => ({ id: 'p', type: 'element', tag: 'p', children: [text('p-text', { nl: words })] })
    const page = (html: string, words = 'Kaart') => body({ id: 'e', type: 'embed', html }, paragraph(words))
    registerActions('entry-probe', ['entry-probe.embed'] as never)
    registerTreeEmbeds(SECTIONS, 'entry-probe.embed')
    try {
      // The editor may not add one; an admin (who holds every action) may.
      await expect(createEntry(editor(), SECTIONS, { data: { title: 'Kaart', body: page('<b>Hier</b>') } })).rejects.toThrow(ShadeError)
      const created = await createEntry(admin(), SECTIONS, { data: { title: 'Kaart', body: page('<b>Hier</b>') } })
      // The editor saves the page with the embed as it is, changing the rest; changing the embed is refused.
      const kept = await saveEntry(editor(), SECTIONS, created.id, { data: { title: 'Kaart', body: page('<b>Hier</b>', 'Plattegrond') }, baseVersionId: created.meta.latestVersionId })
      expect(kept.data.body).toEqual(page('<b>Hier</b>', 'Plattegrond'))
      let issues: { path: string, message: string }[] = []
      try {
        await saveEntry(editor(), SECTIONS, created.id, { data: { title: 'Kaart', body: page('<b>Daar</b>') }, baseVersionId: kept.meta.latestVersionId })
      } catch (error) {
        issues = (error as ShadeError).issues ?? []
      }
      expect(issues).toEqual([{ path: 'data.body', message: 'Only someone who may embed HTML adds or changes an embed', key: 'entries.errors.embedRight' }])
      // Publishing what was saved is no change.
      await publishEntry(admin(), SECTIONS, created.id, {})
      expect((await getPublicEntry(admin(), SECTIONS, created.id)).data.body).toEqual(page('<b>Hier</b>', 'Plattegrond'))
    } finally {
      unregisterTreeEmbeds(SECTIONS)
      unregisterActions(['entry-probe.embed'])
    }
  })

  it('holds builders and content editors to their role and the locks, against what is stored (C6)', async () => {
    const as = (customRole: string): ServiceContext => ({ ...admin(), actor: { id: SYSTEM_ACTOR_ID, role: 'editor', customRole, name: customRole } })
    const card = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: 'component', component: 'card', props: { title: { kind: 'literal', value: { nl: id } } }, ...extra })
    const page = (...nodes: unknown[]) => body(...nodes)
    registerActions('entry-probe', ['entry-probe.design', 'entry-probe.build'] as never)
    registerTreeComponents(SECTIONS, async () => name => (name === 'card' ? { props: { title: { type: 'text', required: true } }, slots: {} } : undefined))
    registerTreeRoles(SECTIONS, { design: 'entry-probe.design', build: 'entry-probe.build' })
    setCustomRoles([
      { key: 'builder', actions: [`collections.${SECTIONS}.read`, `collections.${SECTIONS}.update`, 'entry-probe.build'] },
      { key: 'writer', actions: [`collections.${SECTIONS}.read`, `collections.${SECTIONS}.update`] }
    ])
    const issuesOf = async (save: Promise<unknown>) => {
      try {
        await save
      } catch (error) {
        return ((error as ShadeError).issues ?? []).map(issue => issue.message)
      }
      return []
    }
    try {
      const lockedHeading = { ...(section.nodes[0] as { children: Record<string, unknown>[] }), locks: { structure: true, styles: true } }
      const created = await createEntry(admin(), SECTIONS, { data: { title: 'Kaart', body: page(lockedHeading, card('one')) } })
      const save = (ctx: ServiceContext, tree: unknown) => saveEntry(ctx, SECTIONS, created.id, { data: { title: 'Kaart', body: tree }, baseVersionId: created.meta.latestVersionId })
      // A content editor changes texts, not what is on the page.
      const reworded = { ...lockedHeading, children: [lockedHeading.children[0], { ...lockedHeading.children[1], attributes: { href: { kind: 'literal', value: '/over' } } }] }
      expect(await issuesOf(save(as('writer'), page(reworded, card('one'))))).toEqual([])
      expect(await issuesOf(save(as('writer'), page(lockedHeading, card('one'), card('two'))))).toEqual(['Only a builder or a designer adds to a page'])
      // A builder places components, but not elements, and not past a lock.
      expect(await issuesOf(save(as('builder'), page(lockedHeading, card('one'), card('two'))))).toEqual([])
      expect(await issuesOf(save(as('builder'), page(lockedHeading)))).toEqual([])
      expect(await issuesOf(save(as('builder'), page(card('one'))))).toEqual(['A builder removes components, not elements'])
      expect(await issuesOf(save(as('builder'), page({ ...lockedHeading, locks: undefined }, card('one'))))).toEqual(['Only a designer sets or lifts locks'])
      // A designer (an admin holds every action) changes anything.
      expect(await issuesOf(save(admin(), page(card('one'))))).toEqual([])
    } finally {
      setCustomRoles([])
      unregisterTreeRoles(SECTIONS)
      unregisterTreeComponents(SECTIONS)
      unregisterActions(['entry-probe.design', 'entry-probe.build'])
    }
  })

  it('sends a client island\'s form to a published form with its fields, and reads the page in each language (C5c)', async () => {
    const contact = await createEntry(admin(), 'forms', { data: { title: 'Contact', fields: [{ label: 'Naam', type: 'text', required: true }, { label: 'Vraag', type: 'textarea', required: false }], submitLabel: 'Verstuur', successMessage: 'Dank je' } })
    const draft = await createEntry(admin(), 'forms', { data: { title: 'Concept', fields: [{ label: 'Naam', type: 'text', required: true }], submitLabel: 'Verstuur', successMessage: 'Dank je' } })
    await publishEntry(admin(), 'forms', contact.id, {})
    const control = (id: string, name: string) => ({ id, type: 'element', tag: 'input', attributes: { name: { kind: 'literal', value: name } } })
    const island = (to: string, controls = [control('naam', 'f0'), control('vraag', 'f1')]) => body({
      id: 'i',
      type: 'island',
      render: 'client',
      state: { status: { type: 'text', initial: { kind: 'literal', value: '' } } },
      children: [{
        id: 'f',
        type: 'element',
        tag: 'form',
        events: [{ on: 'submit', actions: [{ action: 'sendForm', to, status: 'status' }] }],
        children: [...controls, { id: 'b', type: 'element', tag: 'button', attributes: { type: { kind: 'literal', value: 'submit' } }, children: [text('b-text', { nl: 'Verstuur' })] }]
      }]
    })
    const saved = await createEntry(admin(), SECTIONS, { data: { title: 'Contact', body: island(contact.id) } })
    expect(saved.data.body).toEqual(island(contact.id))
    // A form that isn't published, and a required field left out.
    expect(await refused(island(draft.id))).toEqual([{ path: 'data.body.nodes.0.children.0.events.0.actions.0.to', message: 'There is no published form with this id' }])
    expect(await refused(island(contact.id, [control('vraag', 'f1')]))).toEqual([{ path: 'data.body.nodes.0.children.0.events.0.actions.0.to', message: 'The form needs its field f0' }])
    // The page in each language, for a language switcher.
    const languages = body({ id: 'n', type: 'element', tag: 'nav', children: [{
      id: 'e',
      type: 'each',
      source: { kind: 'binding', expression: { type: 'path', root: 'page', keys: ['languages'] } },
      item: 'language',
      key: { type: 'path', root: 'language', keys: ['code'] },
      children: [{ id: 'a', type: 'element', tag: 'a', attributes: { href: { kind: 'binding', expression: { type: 'path', root: 'language', keys: ['url'] } }, hreflang: { kind: 'binding', expression: { type: 'path', root: 'language', keys: ['code'] } } }, children: [{ id: 't', type: 'text', value: { kind: 'binding', expression: { type: 'path', root: 'language', keys: ['name'] } } }] }]
    }] })
    await expect(createEntry(admin(), SECTIONS, { data: { title: 'Talen', body: languages } })).resolves.toBeTruthy()
  })

  it('refuses an image that isn\'t in the media library', async () => {
    const image = body({ id: 'img', type: 'element', tag: 'img', attributes: { src: { kind: 'literal', value: { mediaId: '7d2f9a2e-1c4b-4c8e-9a51-3f0f1b2c3d4e' } }, alt: { kind: 'literal', value: { nl: 'Een foto' } } } })
    expect((await refused(image)).map(issue => issue.path)).toEqual([expect.stringMatching(/^data\.body\.nodes\.0\.attributes\.src/)])
  })
})
