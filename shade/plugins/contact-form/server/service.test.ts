import '../../../blocks'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import contactForm from '../plugin'
import { contactFormSubmissions } from './contact-form.sql'
import type { ServiceContext } from '../../../platform/context'
import { tables } from '../../../platform/db'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { registerCollectionActions, resetPermissions } from '../../../platform/permissions'
import { loadPlugins, setPluginSwitch } from '../../../platform/plugins'
import { createVault } from '../../../platform/vault'
import { SYSTEM_ACTOR_ID } from '../../../features/audit/server/audit'
import { builtinCollections, clearCollections, registerCollections } from '../../../features/entries/shared'
import { createEntry, publishEntry } from '../../../features/entries/server/collections'
import { updateEmailSettings } from '../../../features/email/server/email'
import type { EmailDriver } from '../../../features/email/server/drivers/types'
import { listPlugins, refreshPluginSwitch, setPluginEnabled, updatePluginSettings } from '../../../features/plugins/server/plugins'
import { recipientsOf } from './notify'
import { getRetention, purgeExpired } from '../../../features/retention/server/retention'
import { erasePersonalData, findPersonalData } from '../../../features/privacy/server/privacy'
import { countUnread, listSubmissions, markRead, submit } from './service'

const pluginsDir = fileURLToPath(new URL('../..', import.meta.url))
const vault = createVault('a-test-secret-that-is-long-enough-to-use')
const message = { name: 'Ann de Vries', email: 'ann@example.org', message: 'Hallo!\nHoe laat zijn jullie open?', elapsedMs: 8000 }

describe('recipientsOf', () => {
  it('reads the valid addresses from the setting', () => {
    expect(recipientsOf({ recipients: 'info@example.org, sales@example.org\nnot-an-address' })).toEqual(['info@example.org', 'sales@example.org'])
    expect(recipientsOf({})).toEqual([])
  })
})

describe.skipIf(!TEST_DATABASE_URL)('contact form', () => {
  let test: TestDatabase
  let sent: Parameters<EmailDriver['send']>[0][]
  let mailFails: boolean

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
    sent = []
    mailFails = false
    await test.db.delete(contactFormSubmissions)
    await test.db.delete(tables.plugins)
    await test.db.delete(tables.serviceSettings)
    await refreshPluginSwitch(test.db)
  })

  function context(actor: ServiceContext['actor'], via: ServiceContext['via'] = 'admin'): ServiceContext {
    return {
      db: test.db,
      actor,
      via,
      get storage(): never {
        throw new Error('unused')
      },
      deploy: { request: () => {}, flush: async () => {} },
      hooks: noopHooks,
      vault,
      mail: {
        send: async (mail) => {
          if (mailFails) throw new Error('SMTP down')
          sent.push(mail)
        }
      }
    }
  }
  const admin = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  const visitor = () => context(null, 'api')

  async function setUp() {
    await updateEmailSettings(admin(), { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'site@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: '' } })
    await updatePluginSettings(admin(), 'contact-form', { values: { recipients: 'info@example.org' } })
    await setPluginEnabled(admin(), 'contact-form', { enabled: true })
  }

  it('needs email and a recipient before it can be switched on', async () => {
    const [info] = await listPlugins(admin())
    expect(info).toMatchObject({ name: 'contact-form', needsSetup: true, missingServices: ['email'] })
    await expect(setPluginEnabled(admin(), 'contact-form', { enabled: true })).rejects.toMatchObject({ code: 'CONFLICT', message: '"contact-form" needs email to be set up first' })
    await setUp()
    expect((await listPlugins(admin()))[0]).toMatchObject({ enabled: true, needsSetup: false, missingServices: [] })
  })

  it('stores a message with a hashed IP and emails the recipients, replying to the sender', async () => {
    await setUp()
    expect(await submit(visitor(), message, { ip: '192.0.2.7' })).toEqual({ ok: true })
    const [row] = await test.db.select().from(contactFormSubmissions)
    expect(row).toMatchObject({ name: 'Ann de Vries', email: 'ann@example.org', read: false, pageId: null, ipHash: vault.hash('192.0.2.7') })
    expect(JSON.stringify(row)).not.toContain('192.0.2.7')

    expect(sent).toEqual([{
      to: ['info@example.org'],
      subject: 'Nieuw bericht van Ann de Vries via My site',
      text: expect.stringContaining('Hoe laat zijn jullie open?'),
      replyTo: 'ann@example.org',
      from: { name: 'Voorbeeld', address: 'site@example.org' }
    }])
  })

  it('writes to each recipient in their own language: the choice of an editor, else the site language', async () => {
    await setUp()
    await updatePluginSettings(admin(), 'contact-form', { values: { recipients: 'info@example.org, Bea@Example.org' } })
    await test.db.insert(tables.users).values({ email: 'bea@example.org', name: 'Bea', role: 'editor', locale: 'en' })
    try {
      sent = []
      await submit(visitor(), message, { ip: '192.0.2.8' })
      expect(sent.map(mail => [mail.to, mail.subject])).toEqual([
        [['info@example.org'], 'Nieuw bericht van Ann de Vries via My site'],
        [['Bea@Example.org'], 'New message from Ann de Vries via My site']
      ])
      expect(sent[0]!.text).toContain('schreef via het contactformulier')
    } finally {
      await test.db.delete(tables.users)
    }
  })

  it('ignores bots quietly, keeps messages when mail fails, and only trusts real forms', async () => {
    await setUp()
    expect(await submit(visitor(), { ...message, website: 'http://spam.example' } as never, { ip: null })).toEqual({ ok: true })
    expect(await submit(visitor(), { ...message, elapsedMs: 400 }, { ip: null })).toEqual({ ok: true })
    expect(await test.db.select().from(contactFormSubmissions)).toEqual([])

    mailFails = true
    expect(await submit(visitor(), message, { ip: null })).toEqual({ ok: true })
    expect(await test.db.select().from(contactFormSubmissions)).toHaveLength(1)

    // A page and form id are only kept when that published page has that form.
    const page = await createEntry(admin(), 'pages', { data: { title: 'Contact', slug: 'contact', content: [
      { id: 'form1', type: 'contact-form.form', variant: 'stacked', props: { headline: '', intro: '', submitLabel: 'Verstuur', successMessage: 'Bedankt!', consentLabel: '' } }
    ] } })
    await publishEntry(admin(), 'pages', page.id, {})
    await submit(visitor(), { ...message, pageId: page.id, formBlockId: 'form1' }, { ip: null })
    await submit(visitor(), { ...message, pageId: page.id, formBlockId: 'other' }, { ip: null })
    const rows = await test.db.select({ pageId: contactFormSubmissions.pageId, formBlockId: contactFormSubmissions.formBlockId }).from(contactFormSubmissions)
    expect(rows).toEqual(expect.arrayContaining([{ pageId: page.id, formBlockId: 'form1' }, { pageId: null, formBlockId: null }]))
  })

  it('needs consent when the form asks for it, and keeps what the visitor ticked', async () => {
    await setUp()
    const page = await createEntry(admin(), 'pages', { data: { title: 'Privacy', slug: 'privacy-form', content: [
      { id: 'asks', type: 'contact-form.form', variant: 'stacked', props: { headline: '', intro: '', submitLabel: 'Verstuur', successMessage: 'Bedankt!', consentLabel: 'Ik ga akkoord met de privacyverklaring.' } }
    ] } })
    await publishEntry(admin(), 'pages', page.id, {})
    await expect(submit(visitor(), { ...message, pageId: page.id, formBlockId: 'asks' }, { ip: null })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'consent' }] })
    await submit(visitor(), { ...message, pageId: page.id, formBlockId: 'asks', consent: 'Ik ga akkoord met de privacyverklaring.' }, { ip: null })
    const { items } = await listSubmissions(admin(), {})
    expect(items).toHaveLength(1)
    expect(items[0]!.consent).toMatchObject({ text: 'Ik ga akkoord met de privacyverklaring.' })
    expect(Date.now() - new Date(items[0]!.consent!.at).getTime()).toBeLessThan(60_000)
  })

  it('lists, searches and marks messages, for people with the permissions', async () => {
    await setUp()
    await submit(visitor(), message, { ip: null })
    await submit(visitor(), { ...message, name: 'Bob', email: 'bob@example.org', message: 'Offerte graag' }, { ip: null })

    expect((await countUnread(admin())).count).toBe(2)
    const found = await listSubmissions(admin(), { search: 'offerte' })
    expect(found.items.map(item => item.name)).toEqual(['Bob'])
    await markRead(admin(), found.items[0]!.id, { read: true })
    expect((await countUnread(admin())).count).toBe(1)
    expect((await listSubmissions(admin(), { unreadOnly: true })).items.map(item => item.name)).toEqual(['Ann de Vries'])
    expect((await listSubmissions(admin(), { unreadOnly: 'true' })).total).toBe(1)

    const ai = context({ id: SYSTEM_ACTOR_ID, role: 'ai', name: 'Bot' })
    await expect(listSubmissions(ai, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(markRead(admin(), '00000000-0000-4000-8000-000000000000', { read: true })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('deletes messages older than their retention period, also while the plugin is off', async () => {
    const { kinds } = await getRetention(admin())
    expect(kinds.find(kind => kind.key === 'contact-form.messages')).toMatchObject({ days: 365, minDays: 30, label: 'contactForm.retention.messages' })
    const now = new Date()
    const old = new Date(now.getTime() - 366 * 24 * 60 * 60 * 1000)
    await test.db.insert(contactFormSubmissions).values([
      { name: 'Oud', email: 'oud@example.org', message: 'Lang geleden', createdAt: old },
      { name: 'Nieuw', email: 'nieuw@example.org', message: 'Net', createdAt: now }
    ])
    expect(await purgeExpired(admin(), now)).toMatchObject({ 'contact-form.messages': 1 })
    expect((await test.db.select().from(contactFormSubmissions)).map(row => row.name)).toEqual(['Nieuw'])
  })

  it('hands over and deletes the messages of one person on request', async () => {
    await test.db.insert(contactFormSubmissions).values([
      { name: 'Ann', email: 'Ann@Example.org', message: 'Hallo' },
      { name: 'Bob', email: 'bob@example.org', message: 'Hoi' }
    ])
    const found = await findPersonalData(admin(), { email: 'ann@example.org' })
    expect(found.kinds.find(kind => kind.key === 'contact-form.messages')?.records).toMatchObject([{ name: 'Ann', message: 'Hallo' }])
    expect((await erasePersonalData(admin(), { email: 'ann@example.org' })).deleted).toMatchObject({ 'contact-form.messages': 1 })
    expect((await test.db.select().from(contactFormSubmissions)).map(row => row.name)).toEqual(['Bob'])
  })
})
