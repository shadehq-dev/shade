// What the team's own settings need, and the capability check the API runs, as the API registers them.
import '../../../../features/team/server/kept-data.ts'
import '../../../../features/plugin-manager/server/capabilities.ts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../exports/tables-all.ts'
import { loadPlugins } from '../../../../exports/plugins-all.ts'
import type { Actor } from '../../../../kernel/actor.ts'
import { asPlugin, accountRouteContext, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { resetPermissions } from '../../../../kernel/permissions.ts'
import { definePlugin } from '../../../../kernel/plugins/define.ts'
import { setPluginSwitch } from '../../../../kernel/plugins/switch.ts'
import { eraseAccountData, erasePersonalData, findPersonalData } from '../../../../features/privacy/server/privacy.ts'
import { registerProviderSetup } from '../../../../features/providers/server/index.ts'
import { registerNotificationMethod, unregisterNotificationMethod } from '../../../../features/notify/server/methods.ts'
import { chooseNotificationMethods, notifyChoices } from '../../../../features/notify/server/preferences.ts'
import '../../../../features/notify/server/notify.ts'
import { insertAccounts } from '../../../testing/accounts.ts'

/*
 * A person's own choice of notify notification methods (decision 0002 point 9.6): only the signed-in account of a plugin's account route
 * reads or changes their own, among the notification methods that plugin offers; kept with the account, found, downloaded and
 * erased with them (decision 0017 point 3).
 */

const clinic = definePlugin({ name: 'clinic', version: '1.0.0', description: 'Test only', capabilities: { notify: { methods: ['email', 'text'] } } })
const salon = definePlugin({ name: 'salon', version: '1.0.0', description: 'Test only', capabilities: { notify: { methods: ['email'] } } })
const quiet = definePlugin({ name: 'quiet', version: '1.0.0', description: 'Test only' })

describe('notify method choices (decision 0002 point 9.6)', () => {
  let test: TestDatabase
  let ann = ''
  let bob = ''
  beforeAll(async () => {
    test = await createTestDatabase()
    registerProviderSetup({ name: 'text-test', configured: async () => true })
    registerNotificationMethod({ name: 'text', provider: 'text-test', needsOptIn: true, addressOf: person => person.email, send: async () => 'sent' })
    await loadPlugins([clinic, salon, quiet], { db: test.db, migrate: false })
    setPluginSwitch(['clinic', 'salon', 'quiet'], ['clinic', 'salon', 'quiet'])
  })
  afterAll(async () => {
    unregisterNotificationMethod('text')
    await loadPlugins([], { db: undefined as never, migrate: false })
    setPluginSwitch([], [])
    resetPermissions()
    await test.drop()
  })
  beforeEach(async () => {
    for (const table of [tables.notificationMethodChoices, tables.accounts]) await test.db.delete(table)
    ann = (await insertAccounts(test.db, [{ email: 'ann@example.org', name: 'Ann' }]))[0]!.id
    bob = (await insertAccounts(test.db, [{ email: 'bob@example.org', name: 'Bob' }]))[0]!.id
  })

  const system: Actor = { id: '00000000-0000-0000-0000-000000000000', role: 'admin', name: 'System' }
  const ctx = (actor: Actor | null = null) => ({ db: test.db, actor, via: actor ? 'admin' : 'api' }) as ServiceContext
  /** The plugin's account route, for the signed-in `account`. */
  const routeOf = (plugin: string, account: string) => accountRouteContext(asPlugin(ctx(), plugin), { id: account })
  const choices = async () => (await test.db.select().from(tables.notificationMethodChoices)).map(row => [row.accountId, row.method]).sort()

  it('offers the plugin\'s methods, email chosen while the person chose nothing, and keeps their own choice', async () => {
    expect(await notifyChoices(routeOf('clinic', ann), { id: ann })).toEqual([
      { name: 'email', chosen: true, ready: false },
      { name: 'text', chosen: false, ready: true }
    ])
    expect(await chooseNotificationMethods(routeOf('clinic', ann), { id: ann }, ['text'])).toEqual([
      { name: 'email', chosen: false, ready: false },
      { name: 'text', chosen: true, ready: true }
    ])
    // Another plugin's choice touches only the notification methods it offers: her text stays.
    await chooseNotificationMethods(routeOf('salon', ann), { id: ann }, ['email'])
    expect(await choices()).toEqual([[ann, 'email'], [ann, 'text']].sort())
    await chooseNotificationMethods(routeOf('salon', ann), { id: ann }, [])
    expect(await choices()).toEqual([[ann, 'text']])
  })

  it('refuses anyone but the signed-in account of the request, a method the plugin does not offer, and a plugin without notify (threat: spoofed choices)', async () => {
    // Another account's id, taken from a body: refused, nothing written.
    await expect(chooseNotificationMethods(routeOf('clinic', ann), { id: bob }, ['text'])).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(notifyChoices(routeOf('clinic', ann), { id: bob })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // No request account: a schedule, a public route, a plugin's own actor.
    await expect(chooseNotificationMethods(asPlugin(ctx(), 'clinic'), { id: ann }, ['text'])).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(chooseNotificationMethods(routeOf('clinic', ann), null, ['text'])).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Another plugin's account route context stands for that plugin only.
    await expect(chooseNotificationMethods(Object.create(routeOf('salon', ann), { plugin: { value: 'clinic' } }) as ServiceContext, { id: ann }, ['text'])).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // The salon does not offer text; nobody offers whatsapp; quiet has no notify; core's own context is no plugin.
    await expect(chooseNotificationMethods(routeOf('salon', ann), { id: ann }, ['text'])).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(chooseNotificationMethods(routeOf('clinic', ann), { id: ann }, ['whatsapp'])).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(chooseNotificationMethods(routeOf('quiet', ann), { id: ann }, ['email'])).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(chooseNotificationMethods(ctx(system), { id: ann }, ['email'])).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(chooseNotificationMethods(routeOf('clinic', ann), { id: ann }, ['NOT A NAME'])).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await choices()).toEqual([])
  })

  it('is found, downloaded and erased with the person, and deleted with their account (decision 0017 point 3)', async () => {
    await chooseNotificationMethods(routeOf('clinic', ann), { id: ann }, ['text'])
    await chooseNotificationMethods(routeOf('clinic', bob), { id: bob }, ['text', 'email'])
    const found = JSON.stringify(await findPersonalData(ctx(system), { email: 'ann@example.org' }))
    expect(found).toContain('notification-methods')
    expect(found).toContain('"method":"text"')
    await erasePersonalData(ctx(system), { email: 'ann@example.org' })
    expect(await choices()).toEqual([[bob, 'email'], [bob, 'text']].sort())
    await eraseAccountData(test.db, [bob])
    expect(await choices()).toEqual([])
  })
})
