import '../../../blocks'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import contactForm from '../plugin'
import { contactFormSubmissions } from './contact-form.sql'
import type { BlockNode } from '../../../blocks/types'
import type { ServiceContext } from '../../../platform/context'
import { tables } from '../../../platform/db'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { registerCollectionActions, resetPermissions } from '../../../platform/permissions'
import { isPluginOn, loadPlugins, setPluginSwitch } from '../../../platform/plugins'
import { SYSTEM_ACTOR_ID } from '../../../features/audit/server/audit'
import { builtinCollections, clearCollections, registerCollections } from '../../../features/entries/shared'
import { createEntry, getEntry, publishEntry } from '../../../features/entries/server/collections'
import { getPublicPage } from '../../../features/publishing/server/public'
import { getPluginBackup, getPluginImpact, listPluginBackups, deletePluginBackup, exportPluginData, turnOffPlugin, uninstallPlugin } from '../../../features/plugins/server/turn-off'
import { listPlugins, refreshPluginSwitch, setPluginEnabled, updatePluginSettings } from '../../../features/plugins/server/plugins'
import { updateEmailSettings } from '../../../features/email/server/email'
import { createVault } from '../../../platform/vault'

const vault = createVault('a-test-secret-that-is-long-enough-to-use')

const pluginsDir = fileURLToPath(new URL('../..', import.meta.url))

const form = (id: string): BlockNode => ({
  id,
  type: 'contact-form.form',
  variant: 'stacked',
  props: { headline: 'Mail ons', intro: '', submitLabel: 'Verstuur', successMessage: 'Bedankt!', consentLabel: '' }
})

// The guided turn-off and uninstall (features/plugins/server/turn-off.ts), on the reference plugin.
describe.skipIf(!TEST_DATABASE_URL)('turning the contact form plugin off', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
    await loadPlugins([contactForm], { db: test.db, migrate: true, pluginsDir })
    registerCollections(builtinCollections)
    registerCollectionActions(builtinCollections)
  })
  afterAll(async () => {
    setPluginSwitch([], [])
    clearCollections()
    resetPermissions()
    await test.drop()
  })
  beforeEach(async () => {
    await test.db.delete(tables.plugins)
    await test.db.delete(contactFormSubmissions)
    await refreshPluginSwitch(test.db)
    // The contact form needs email and somewhere to send messages before it can be switched on.
    await updateEmailSettings(admin(), { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: '' } })
    await updatePluginSettings(admin(), 'contact-form', { values: { recipients: 'info@example.org' } })
  })

  const admin = (): ServiceContext => ({
    db: test.db,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    get storage(): never {
      throw new Error('unused')
    },
    deploy: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    vault
  })

  const submission = () => test.db.insert(contactFormSubmissions).values({ name: 'Ann', email: 'ann@example.org', message: 'Hallo' })

  it('reports what switching off affects', async () => {
    await setPluginEnabled(admin(), 'contact-form', { enabled: true })
    const page = await createEntry(admin(), 'pages', { data: { title: 'Contact', slug: 'contact-1', content: [form('f1')] } })
    await submission()

    const impact = await getPluginImpact(admin(), 'contact-form')
    expect(impact).toMatchObject({
      enabled: true,
      blocks: [{ collection: 'pages', id: page.id, title: 'Contact', in: ['latest'] }],
      data: [{ table: 'contact_form_submissions', rows: 1 }],
      guards: [],
      holdsData: true
    })
  })

  it('asks for the name when data is kept, and can remove the blocks', async () => {
    await setPluginEnabled(admin(), 'contact-form', { enabled: true })
    const page = await createEntry(admin(), 'pages', { data: { title: 'Contact', slug: 'contact-2', content: [form('f1')] } })
    await submission()

    // The plain switch refuses: the data needs the typed confirmation.
    await expect(setPluginEnabled(admin(), 'contact-form', { enabled: false })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(turnOffPlugin(admin(), 'contact-form', { confirm: 'contact' })).rejects.toMatchObject({ code: 'VALIDATION' })

    const after = await turnOffPlugin(admin(), 'contact-form', { blocks: 'remove', confirm: 'contact-form' })
    expect(after).toMatchObject({ enabled: false, blocks: [], holdsData: true })
    expect(isPluginOn('contact-form')).toBe(false)
    expect((await getEntry(admin(), 'pages', page.id)).data.content).toEqual([])
    // Off, data kept.
    expect((await listPlugins(admin()))[0]).toMatchObject({ enabled: false, holdsData: true })
  })

  it('keeps hidden blocks in pages by default, but off the site', async () => {
    await test.db.insert(tables.settings).values({
      id: 1,
      values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: [] }, defaultSeo: { titleTemplate: '%s' } } as never
    }).onConflictDoNothing()
    await setPluginEnabled(admin(), 'contact-form', { enabled: true })
    const page = await createEntry(admin(), 'pages', { data: { title: 'Contact', slug: 'contact-3', content: [form('f1')] } })
    await publishEntry(admin(), 'pages', page.id, {})
    expect((await getPublicPage(admin(), 'contact-3')).content).toHaveLength(1)

    await setPluginEnabled(admin(), 'contact-form', { enabled: false })
    expect((await getEntry(admin(), 'pages', page.id)).data.content).toHaveLength(1)
    // The site never gets a block whose plugin is off; it comes back when the plugin does.
    expect((await getPublicPage(admin(), 'contact-3')).content).toEqual([])
    await setPluginEnabled(admin(), 'contact-form', { enabled: true })
    expect((await getPublicPage(admin(), 'contact-3')).content).toHaveLength(1)
    await setPluginEnabled(admin(), 'contact-form', { enabled: false })
  })

  it('exports, then uninstalls with a backup', async () => {
    await submission()
    const exported = await exportPluginData(admin(), 'contact-form')
    expect(exported.rows).toBe(1)
    expect(exported.data).toMatchObject({ plugin: 'contact-form', tables: { contact_form_submissions: [{ name: 'Ann', email: 'ann@example.org' }] } })

    await setPluginEnabled(admin(), 'contact-form', { enabled: true })
    await expect(uninstallPlugin(admin(), 'contact-form', { confirm: 'contact-form' })).rejects.toMatchObject({ code: 'CONFLICT' })
    await turnOffPlugin(admin(), 'contact-form', { confirm: 'contact-form' })
    await expect(uninstallPlugin(admin(), 'contact-form', { confirm: 'wrong' })).rejects.toMatchObject({ code: 'VALIDATION' })

    const backup = await uninstallPlugin(admin(), 'contact-form', { confirm: 'contact-form' })
    expect(backup).toMatchObject({ plugin: 'contact-form', rows: 1 })
    expect(await test.db.select().from(contactFormSubmissions)).toEqual([])
    expect(await test.db.select().from(tables.plugins)).toEqual([])
    expect((await listPluginBackups(admin())).map(item => item.id)).toEqual([backup.id])
    expect(await getPluginBackup(admin(), backup.id)).toMatchObject({ tables: { contact_form_submissions: [{ message: 'Hallo' }] } })

    await deletePluginBackup(admin(), backup.id)
    expect(await listPluginBackups(admin())).toEqual([])
    const actions = (await test.db.select({ action: tables.auditLog.action }).from(tables.auditLog)).map(entry => entry.action)
    expect(actions).toEqual(expect.arrayContaining(['plugins.export', 'plugins.uninstall', 'plugins.backup.download', 'plugins.backup.delete']))
  })

  it('stops at a guard that blocks', async () => {
    await setPluginEnabled(admin(), 'contact-form', { enabled: true })
    const guards = contactForm.guards
    contactForm.guards = async () => [{ level: 'block', message: 'A booking starts within 24 hours.' }]
    try {
      await expect(turnOffPlugin(admin(), 'contact-form', {})).rejects.toMatchObject({ code: 'CONFLICT', message: 'A booking starts within 24 hours.' })
    } finally {
      contactForm.guards = guards
    }
  })

  it('tells the other admins in their language, and runs the uninstall hook after the backup', async () => {
    const sent: { to: string[], subject: string, text: string }[] = []
    const withMail = (): ServiceContext => Object.assign(Object.create(admin()), { mail: { send: async (message: { to: string[], subject: string, text: string }) => void sent.push(message) } })
    await test.db.insert(tables.users).values([
      { email: 'bea@example.org', name: 'Bea', role: 'admin', locale: 'nl' },
      { email: 'cas@example.org', name: 'Cas', role: 'admin', active: false },
      { email: 'dirk@example.org', name: 'Dirk', role: 'editor' }
    ])
    try {
      await setPluginEnabled(admin(), 'contact-form', { enabled: true })
      await turnOffPlugin(withMail(), 'contact-form', {})
      // Only the other active admins: Bea, in Dutch.
      expect(sent).toMatchObject([{ to: ['bea@example.org'], subject: 'De plug-in contact-form is uitgezet' }])
      expect(sent[0]!.text).toContain('CLI heeft de plug-in contact-form uitgezet.')

      const calls: string[] = []
      contactForm.onUninstall = async (ctx) => {
        calls.push(`backups: ${(await ctx.db.select().from(tables.pluginBackups)).length}`)
        throw new Error('the outside service is down')
      }
      await submission()
      await expect(uninstallPlugin(admin(), 'contact-form', { confirm: 'contact-form' })).rejects.toThrow('the outside service is down')
      expect(calls).toEqual(['backups: 1']) // the backup was there when the hook ran
      // It failed, so nothing was removed: not the data, not the backup.
      expect(await test.db.$count(contactFormSubmissions)).toBe(1)
      expect(await test.db.$count(tables.pluginBackups)).toBe(0)

      contactForm.onUninstall = async () => void calls.push('cleaned up')
      await uninstallPlugin(admin(), 'contact-form', { confirm: 'contact-form' })
      expect(calls).toContain('cleaned up')
      expect(await test.db.$count(contactFormSubmissions)).toBe(0)
    } finally {
      delete contactForm.onUninstall
      await test.db.delete(tables.pluginBackups)
      await test.db.delete(tables.users)
    }
  })
})
