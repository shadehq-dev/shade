// Every feature's manifest part, as the API loads them (decision 0003).
import '../../../../exports/manifest-parts.ts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { updateEmailSettings } from '../../../../features/email/server/email.ts'
// The team tells email each admin's language (registered at load, as in the API).
import '../../../../features/team/server/kept-data.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { resetPermissions } from '../../../../kernel/permissions.ts'
import { definePlugin, loadPlugins, setPluginSwitch } from '../../../../kernel/plugins/index.ts'
import { isPluginOn } from '../../../../kernel/plugins/switch.ts'
import { holdLock } from '../../../testing/locks.ts'
import { refreshPluginSwitch, updatePluginSettings } from '../../../../features/plugin-manager/server/plugins.ts'
import { setPluginEnabled, turnOffPlugin } from '../../../../features/plugin-manager/server/turn-off.ts'
// The capability check the plugins' subscriptions ask (subscribe), as the API loads it.
import '../../../../features/plugin-manager/server/capabilities.ts'
import { runQueuedJobs } from '../../../../kernel/queue/queue.ts'
import { testContext } from '../../../testing/context.ts'
import { publicAddresses, type PublishedAddress } from '../../../../features/paths/server/addresses.ts'

/*
 * The plugin switch as an event (decisions 0012 and 0014: `plugins.plugin.switched`): the plugins
 * hear a plugin switched on or off, with where the admin sent its item pages while it is off; the website plugin's
 * redirects follow it. Every plugin that is on after the switch hears it: the plugin itself only when switched on.
 */

const heard: { by: string, payload: unknown }[] = []
/** Whether the plugins' guard blocks switching them off (their open business, as the appointments plugin's). */
let blocked = false
/** What `plugins.plugin.settings-changed` told. */
const settingsHeard: { by: string, payload: unknown }[] = []
const listening = (name: string) => definePlugin({
  name,
  version: '1.0.0',
  description: 'Test only',
  settings: { fields: [{ kind: 'number', name: 'hours', label: 'Hours', min: 0, max: 168, defaultValue: 24 }, { kind: 'text', name: 'note', label: 'Note', maxLength: 50 }] },
  guards: async () => (blocked ? [{ level: 'block' as const, message: 'An appointment in the next 24 hours.' }] : []),
  capabilities: { subscribe: {} },
  on: {
    'plugins.plugin.switched': async (_ctx, event) => void heard.push({ by: name, payload: event.data }),
    'plugins.plugin.settings-changed': async (_ctx, event) => void settingsHeard.push({ by: name, payload: event.data })
  }
})
const shop = listening('shop')
const listener = listening('listener')

describe('the plugin switch as an event', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
    await loadPlugins([shop, listener], { db: test.db, migrate: false, pluginsDir: '.' })
    await refreshPluginSwitch(test)
  })
  afterAll(async () => {
    setPluginSwitch([], [])
    resetPermissions()
    await test.drop()
  })

  const admin = (): ServiceContext => testContext(test.db)
  /** The plugins' deliveries, as the worker runs them. */
  const deliver = async () => void await runQueuedJobs(admin())

  it('tells the plugins about the switch, with the item pages\' redirect when switched off', async () => {
    await setPluginEnabled(admin(), 'listener', { enabled: true })
    await deliver()
    heard.length = 0
    await setPluginEnabled(admin(), 'shop', { enabled: true })
    await deliver()
    const on = { plugin: 'shop', enabled: true, redirectItemsTo: null, itemPaths: [] }
    // The shop was off when the listener was switched on: it hears that now, once it is on.
    expect(heard).toHaveLength(3)
    expect(heard).toEqual(expect.arrayContaining([
      { by: 'shop', payload: { plugin: 'listener', enabled: true, redirectItemsTo: null, itemPaths: [] } },
      { by: 'shop', payload: on },
      { by: 'listener', payload: on }
    ]))

    heard.length = 0
    await turnOffPlugin(admin(), 'shop', { redirectItemsTo: '/winkel' })
    await deliver()
    // No item pages without a plugin that gives them addresses; the target still goes along.
    expect(heard).toEqual([{ by: 'listener', payload: { plugin: 'shop', enabled: false, redirectItemsTo: '/winkel', itemPaths: [] } }])
    // On again, the shop hears its own switching on, never its switch-off.
    heard.length = 0
    await setPluginEnabled(admin(), 'shop', { enabled: true })
    await deliver()
    expect(heard.filter(entry => entry.by === 'shop')).toEqual([{ by: 'shop', payload: on }])
  })

  it('tells the other admins in the wording an admin edited, in the language of each, else the default (decision 0013 point 23)', async () => {
    const sent: { to: string[], subject: string, text: string }[] = []
    const mailing: ServiceContext = Object.create(admin(), { mail: { value: { send: async (message: { to: string[], subject: string, text: string }) => void sent.push(message) } } })
    await updateEmailSettings(mailing, { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: '' } })
    await test.owner.insert(tables.teamMembers).values([
      { email: 'anna@example.org', name: 'Anna', role: 'admin', locale: 'nl' },
      { email: 'bob@example.org', name: 'Bob', role: 'admin', locale: 'en' }
    ])
    await test.owner.insert(tables.emailTemplates).values({ template: 'alerts.plugin-switched-off', language: 'nl', subject: '{plugin} staat uit', body: '{who} zette {plugin} uit.\n{redirects}\nKlaar.' })
    try {
      await setPluginEnabled(mailing, 'shop', { enabled: true })
      await turnOffPlugin(mailing, 'shop', {})
      expect(sent.find(message => message.to.includes('anna@example.org'))).toMatchObject({ subject: 'shop staat uit', text: 'CLI zette shop uit.\nKlaar.' })
      expect(sent.find(message => message.to.includes('bob@example.org'))).toMatchObject({ subject: 'The shop plugin was switched off', text: 'CLI switched off the shop plugin.\n\n\nThe plugin\'s data is kept. You can switch it on again, export or uninstall it on the Plugins page of your SHADE admin.' })
    } finally {
      await test.owner.delete(tables.teamMembers)
      await test.owner.delete(tables.emailTemplates)
      await test.owner.delete(tables.providerSettings)
    }
  })

  it('checks the plugin guards again within the switch: business that came in while it waited still blocks (the concurrency pass)', async () => {
    await setPluginEnabled(admin(), 'shop', { enabled: true })
    // The turn-off checks the guards, then waits for the plugin switch; meanwhile an appointment is booked.
    const lock = await holdLock(test.db, 'plugins')
    const turningOff = turnOffPlugin(admin(), 'shop', {})
    await lock.waiting(1)
    blocked = true
    try {
      await lock.release()
      await expect(turningOff).rejects.toMatchObject({ code: 'CONFLICT', message: 'An appointment in the next 24 hours.' })
      expect(isPluginOn('shop')).toBe(true)
    } finally {
      blocked = false
    }
  })

  it('tells the plugins that are on which settings of a plugin changed, after the save, and nothing for a save that changes none', async () => {
    await setPluginEnabled(admin(), 'shop', { enabled: true })
    await setPluginEnabled(admin(), 'listener', { enabled: true })
    await deliver()
    settingsHeard.length = 0
    await updatePluginSettings(admin(), 'shop', { values: { hours: 2 } })
    await deliver()
    expect(settingsHeard).toEqual([{ by: 'shop', payload: { plugin: 'shop', changed: ['hours'] } }, { by: 'listener', payload: { plugin: 'shop', changed: ['hours'] } }])
    settingsHeard.length = 0
    await updatePluginSettings(admin(), 'shop', { values: { hours: 2 } })
    await deliver()
    expect(settingsHeard).toEqual([])
  })
})

describe('the plugin switch and the address list', () => {
  let test: TestDatabase
  const things: PublishedAddress[] = [{ collection: 'mapper-things', id: 't1', locale: 'nl', slug: 'dingen/een', path: '/dingen/een', title: 'Ding', noindex: false, publishedAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-01T10:00:00.000Z' }]
  const mapper = definePlugin({
    name: 'mapper',
    version: '1.0.0',
    description: 'Test only: gives addresses of its own',
    paths: { addresses: [{ name: 'mapper.things', covers: collection => collection === 'mapper-things', list: async () => things }] }
  })

  beforeAll(async () => {
    test = await createTestDatabase()
    await loadPlugins([mapper], { db: test.db, migrate: false, pluginsDir: '.' })
    await refreshPluginSwitch(test)
  })
  afterAll(async () => {
    setPluginSwitch([], [])
    await test.drop()
  })

  const admin = (): ServiceContext => testContext(test.db)
  const listed = async () => (await publicAddresses(admin(), { default: 'nl', visible: [] })).map(address => address.path)

  it('follows every address after a switch, reading the switch first, and asks for a rebuild when one moved', async () => {
    const requests: string[] = []
    const worker = testContext(test.db, { rebuild: { request: (reason: string) => void requests.push(reason), flush: async () => {} } })
    await setPluginEnabled(admin(), 'mapper', { enabled: true })
    // The worker that delivers the switch has not heard of it yet.
    setPluginSwitch(['mapper'], [])
    await runQueuedJobs(worker)
    expect(isPluginOn('mapper')).toBe(true)
    expect(await listed()).toEqual(['/dingen/een'])
    expect(requests).toEqual(['Addresses moved'])

    // Off again: its addresses leave the list, with nothing moved and no rebuild asked here.
    requests.length = 0
    await setPluginEnabled(admin(), 'mapper', { enabled: false })
    await runQueuedJobs(worker)
    expect(await listed()).toEqual([])
    expect(await test.owner.$count(tables.publicPaths, sql`${tables.publicPaths.live}`)).toBe(0)
    expect(requests).toEqual([])
  })
})
