// The capability check the API runs (a module without `channels` is refused), as the module manager registers it.
import '../../../../../modules/packages/packages/server/capabilities.ts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import { loadModules } from '../../../../../exports/installed-all.ts'
import type { Actor } from '../../../../../kernel/actor.ts'
import { useBreakers } from '../../../../../kernel/breaker.ts'
import { asModule, inTransaction, type ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import type { OutboundRequest } from '../../../../../kernel/outbound.ts'
import { resetPermissions } from '../../../../../kernel/permissions.ts'
import { defineModule } from '../../../../../kernel/modules/define.ts'
import { setInstalledModuleSwitch } from '../../../../../kernel/modules/switch.ts'
import { createVault } from '../../../../../kernel/vault.ts'
import { erasePersonalData, findPersonalData } from '../../../../../features/privacy/server/privacy.ts'
import { runQueuedJobs } from '../../../../../kernel/queue/queue.ts'
import { signWebhook } from '../../../../../kernel/post-webhook.ts'
import {
  CHANNEL_RETRIES,
  createChannel,
  deleteChannel,
  listChannelDeliveries,
  listChannelKinds,
  listChannels,
  resendChannelDelivery,
  sendChannelMessage,
  sendTestMessage,
  setChannelSeams,
  updateChannel
} from '../../../../../modules/channels/channels/server/channels.ts'

/*
 * Channels (decision 0013): admins add the team's chats and pick the kinds of message each takes; a module sends its
 * message with its change; SHADE draws it for each chat (Slack, Discord, Matrix, a signed webhook), tries six times,
 * logs every delivery, and an admin sends one that did not get through again.
 */

const desk = defineModule({
  name: 'desk',
  version: '1.0.0',
  description: 'Test only',
  capabilities: { channels: { kinds: { ticket: 'A ticket came in', closed: 'A ticket was closed' } } }
})
/** Without the capability: it may send nothing. */
const quiet = defineModule({ name: 'quiet', version: '1.0.0', description: 'Test only' })

const SLACK = 'https://hooks.slack.example/services/T0/B0/secret-part'
const received: { url: string, method: string, headers: Record<string, string>, body: string }[] = []
let answer = 200

describe('channels (decision 0013)', () => {
  let test: TestDatabase
  const vault = createVault('channels-test-secret-0123456789abcdef-0123456789')
  beforeAll(async () => {
    await loadModules([desk, quiet], { db: undefined as never, migrate: false })
    test = await createTestDatabase()
    setChannelSeams({
      resolve: async host => (host === 'inside.example' ? ['10.0.0.5'] : ['8.8.8.8']),
      send: async (url: URL, request: OutboundRequest) => {
        received.push({ url: url.toString(), method: request.method, headers: Object.fromEntries(request.headers.entries()), body: new TextDecoder().decode(request.body ?? new Uint8Array()) })
        return new Response('{}', { status: answer })
      }
    })
  })
  afterAll(async () => {
    setChannelSeams({})
    await loadModules([], { db: undefined as never, migrate: false })
    setInstalledModuleSwitch([], [])
    resetPermissions()
    await test.drop()
  })
  beforeEach(async () => {
    received.length = 0
    answer = 200
    useBreakers(null)
    setInstalledModuleSwitch(['desk', 'quiet'], ['desk', 'quiet'])
    for (const table of [tables.channels, tables.queueOutbox, tables.auditLog, tables.errorLog]) await test.owner.delete(table)
  })

  const admin: Actor = { id: '00000000-0000-0000-0000-000000000000', role: 'admin', name: 'Ann' }
  const editor: Actor = { id: '00000000-0000-0000-0000-000000000001', role: 'editor', name: 'Eve' }
  const ctx = (actor: Actor | null = admin): ServiceContext => ({ db: test.db, actor, via: actor ? 'admin' : 'api', vault, adminUrl: 'https://admin.example' } as ServiceContext)
  const deskCtx = () => asModule(ctx(null), 'desk')
  /** Sends a message as the desk would, in its change's transaction, and runs the queue as the worker would. */
  const send = async (kind: string, message: Parameters<typeof sendChannelMessage>[2]) => {
    const sent = await inTransaction(deskCtx(), txCtx => sendChannelMessage(txCtx, kind, message))
    await runQueuedJobs(ctx())
    return sent
  }
  const TICKET = { title: 'New ticket <b>#12</b>', text: 'From @everyone & <!channel>', status: 'warning' as const, fields: [{ label: 'Queue', value: 'Support' }], link: { label: 'Open the ticket', url: 'https://admin.example/tickets/12' } }

  it('offers admins the kinds the plugins that are on send, and keeps channels to admins', async () => {
    expect(await listChannelKinds(ctx())).toEqual([
      { key: 'desk.closed', plugin: 'desk', description: 'A ticket was closed' },
      { key: 'desk.ticket', plugin: 'desk', description: 'A ticket came in' }
    ])
    setInstalledModuleSwitch(['desk', 'quiet'], ['quiet'])
    expect(await listChannelKinds(ctx())).toEqual([])
    setInstalledModuleSwitch(['desk', 'quiet'], ['desk', 'quiet'])
    for (const run of [() => listChannels(ctx(editor)), () => listChannelKinds(ctx(editor)), () => createChannel(ctx(editor), { transport: 'slack', name: 'Support', url: SLACK, kinds: ['desk.ticket'] })]) {
      await expect(run()).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
    await expect(createChannel(ctx(), { transport: 'slack', name: 'Support', url: 'http://hooks.slack.example/x', kinds: ['desk.ticket'] })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createChannel(ctx(), { transport: 'slack', name: 'Support', url: SLACK, kinds: ['desk.lost'] })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'kinds', message: 'No plugin that is on sends desk.lost' }] })
  })

  it('edits a channel whose kind comes from a plugin that is switched off, and lets that kind be dropped', async () => {
    const { channel } = await createChannel(ctx(), { transport: 'slack', name: 'Support', url: SLACK, kinds: ['desk.closed', 'desk.ticket'] })
    setInstalledModuleSwitch(['desk', 'quiet'], ['quiet'])
    const edit = (kinds: string[]) => updateChannel(ctx(), channel.id, { transport: 'slack', name: 'Steun', kinds })
    expect(await edit(['desk.closed', 'desk.ticket'])).toMatchObject({ name: 'Steun', kinds: ['desk.closed', 'desk.ticket'] })
    expect(await edit(['desk.ticket'])).toMatchObject({ kinds: ['desk.ticket'] })
    // A kind it no longer has is refused again.
    await expect(edit(['desk.ticket', 'desk.closed'])).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('keeps each chat\'s secret sealed and never shows it, gives a webhook\'s signing secret once, and audits changes', async () => {
    const slack = await createChannel(ctx(), { transport: 'slack', name: 'Support', url: SLACK, kinds: ['desk.ticket'] })
    expect(slack).toMatchObject({ secret: null, channel: { name: 'Support', transport: 'slack', target: 'hooks.slack.example', kinds: ['desk.ticket'], enabled: true, lastDelivery: null } })
    const matrix = await createChannel(ctx(), { transport: 'matrix', name: 'Ops', server: 'https://matrix.example/', room: '!ops:matrix.example', token: 'syt_bot_token', kinds: ['desk.ticket'] })
    expect(matrix.channel).toMatchObject({ target: '!ops:matrix.example (https://matrix.example)', matrix: { server: 'https://matrix.example', room: '!ops:matrix.example' } })
    const hook = await createChannel(ctx(), { transport: 'webhook', name: 'CRM', url: 'https://crm.example/in', kinds: ['desk.closed'] })
    expect(hook.secret).toMatch(/^whsec_/)
    const shown = JSON.stringify(await listChannels(ctx()))
    for (const secret of ['secret-part', 'syt_bot_token', hook.secret!]) expect(shown).not.toContain(secret)
    // A change without the token keeps it; the kind of chat stays.
    await updateChannel(ctx(), matrix.channel.id, { transport: 'matrix', name: 'Ops desk', server: 'https://matrix.example', room: '!ops:matrix.example', kinds: ['desk.ticket', 'desk.closed'] })
    const [row] = await test.owner.select().from(tables.channels).where(eq(tables.channels.id, matrix.channel.id))
    expect(vault.open(row!.secretSealed)).toBe('syt_bot_token')
    await expect(updateChannel(ctx(), matrix.channel.id, { transport: 'slack', name: 'Ops', url: SLACK, kinds: ['desk.ticket'] })).rejects.toMatchObject({ code: 'VALIDATION' })
    // A form loaded before someone else's change is refused.
    await expect(updateChannel(ctx(), slack.channel.id, { transport: 'slack', name: 'Steun', kinds: ['desk.ticket'], baseUpdatedAt: '2020-01-01T00:00:00.000Z' })).rejects.toMatchObject({ code: 'CONFLICT' })
    await deleteChannel(ctx(), hook.channel.id)
    expect((await listChannels(ctx())).map(channel => channel.name)).toEqual(['Support', 'Ops desk'])
    expect((await test.owner.select().from(tables.auditLog)).map(entry => entry.action).sort()).toEqual(['channels.create', 'channels.create', 'channels.create', 'channels.delete', 'channels.update'])
  })

  it('sends a plugin\'s message with its change to each channel that takes it, drawn for its chat and escaped', async () => {
    await createChannel(ctx(), { transport: 'slack', name: 'Support', url: SLACK, kinds: ['desk.ticket'] })
    await createChannel(ctx(), { transport: 'discord', name: 'Discord', url: 'https://discord.example/api/webhooks/1/abc', kinds: ['desk.ticket'] })
    const matrix = await createChannel(ctx(), { transport: 'matrix', name: 'Ops', server: 'https://matrix.example', room: '!ops:matrix.example', token: 'syt_bot_token', kinds: ['desk.ticket'] })
    const hook = await createChannel(ctx(), { transport: 'webhook', name: 'CRM', url: 'https://crm.example/in', kinds: ['desk.ticket'] })
    const off = await createChannel(ctx(), { transport: 'slack', name: 'Off', url: 'https://hooks.slack.example/off', kinds: ['desk.ticket'] })
    await updateChannel(ctx(), off.channel.id, { transport: 'slack', name: 'Off', kinds: ['desk.ticket'], enabled: false })
    await createChannel(ctx(), { transport: 'slack', name: 'Closed only', url: 'https://hooks.slack.example/closed', kinds: ['desk.closed'] })

    // Only from a module's own context with the capability, for a kind it declares.
    await expect(sendChannelMessage(ctx(), 'ticket', TICKET)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(sendChannelMessage(asModule(ctx(null), 'quiet'), 'ticket', TICKET)).rejects.toThrow()
    await expect(send('lost', TICKET)).rejects.toMatchObject({ code: 'VALIDATION' })
    // Not sent when the change rolls back.
    await expect(inTransaction(deskCtx(), async (txCtx) => {
      await sendChannelMessage(txCtx, 'ticket', TICKET)
      throw new Error('rolled back')
    })).rejects.toThrow('rolled back')
    expect(await test.owner.select().from(tables.channelDeliveries)).toEqual([])

    expect(await send('ticket', TICKET)).toEqual({ channels: 4 })
    expect(received.map(request => `${request.method} ${new URL(request.url).host}`).sort()).toEqual(['POST crm.example', 'POST discord.example', 'POST hooks.slack.example', 'PUT matrix.example'])
    const to = (host: string) => received.find(request => new URL(request.url).host === host)!

    const slack = to('hooks.slack.example')
    expect(slack.url).toBe(SLACK)
    // The header is plain text (shown as written); every mrkdwn part is escaped.
    expect(JSON.parse(slack.body).text).toBe('New ticket &lt;b&gt;#12&lt;/b&gt;: https://admin.example/tickets/12')
    expect(slack.body).not.toContain('<!channel>')
    expect(slack.body).toContain('&lt;!channel&gt;')
    expect(JSON.parse(slack.body)).toMatchObject({ attachments: [{ color: '#d97706' }] })

    const discord = JSON.parse(to('discord.example').body)
    expect(discord).toMatchObject({ allowed_mentions: { parse: [] }, embeds: [{ title: 'New ticket <b>#12</b>', url: 'https://admin.example/tickets/12', color: 0xd97706, fields: [{ name: 'Queue', value: 'Support', inline: true }] }] })
    expect(discord.embeds[0].description).not.toContain('@everyone')

    const room = to('matrix.example')
    const delivery = (await listChannelDeliveries(ctx(), matrix.channel.id)).items[0]!
    expect(room.url).toBe(`https://matrix.example/_matrix/client/v3/rooms/${encodeURIComponent('!ops:matrix.example')}/send/m.room.message/${delivery.id}`)
    expect(room.headers.authorization).toBe('Bearer syt_bot_token')
    const event = JSON.parse(room.body)
    expect(event).toMatchObject({ msgtype: 'm.notice', format: 'org.matrix.custom.html' })
    expect(event.formatted_body).toContain('New ticket &lt;b&gt;#12&lt;/b&gt;')
    expect(event.formatted_body).toContain('<a href="https://admin.example/tickets/12">Open the ticket</a>')

    const webhook = to('crm.example')
    expect(JSON.parse(webhook.body)).toMatchObject({ type: 'desk.ticket', data: TICKET })
    const [hookRow] = await test.owner.select().from(tables.channels).where(eq(tables.channels.id, hook.channel.id))
    const secret = vault.open(hookRow!.secretSealed)
    expect(webhook.headers['webhook-signature']).toBe(signWebhook(secret, webhook.headers['webhook-id']!, Number(webhook.headers['webhook-timestamp']), webhook.body))

    expect(delivery).toMatchObject({ kind: 'desk.ticket', title: 'New ticket <b>#12</b>', status: 'delivered', attempts: 1 })
  })

  it('draws a compact message as one line with its link', async () => {
    await createChannel(ctx(), { transport: 'slack', name: 'Support', url: SLACK, kinds: ['desk.ticket'] })
    await createChannel(ctx(), { transport: 'discord', name: 'Discord', url: 'https://discord.example/api/webhooks/1/abc', kinds: ['desk.ticket'] })
    await send('ticket', { layout: 'compact', title: 'New ticket', fields: [{ label: 'Hidden', value: 'in compact' }], link: { label: 'Open', url: 'https://admin.example/t/1' } })
    expect(JSON.parse(received.find(request => request.url === SLACK)!.body)).toEqual({ text: 'New ticket: https://admin.example/t/1', blocks: [{ type: 'section', text: { type: 'mrkdwn', text: '*New ticket* · <https://admin.example/t/1|Open>' } }] })
    expect(JSON.parse(received.find(request => request.url !== SLACK)!.body)).toEqual({ allowed_mentions: { parse: [] }, content: '**New ticket** · https://admin.example/t/1' })
  })

  it('tries six times, calls it failed after the last, and sends it again when asked; a test message reaches a channel that is off', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { channel } = await createChannel(ctx(), { transport: 'slack', name: 'Support', url: SLACK, kinds: ['desk.ticket'] })
    answer = 503
    await send('ticket', TICKET)
    for (let attempt = 2; attempt <= CHANNEL_RETRIES + 1; attempt++) {
      useBreakers(null)
      await runQueuedJobs(ctx(), attempt)
    }
    let [delivery] = (await listChannelDeliveries(ctx(), channel.id)).items
    expect(delivery).toMatchObject({ status: 'failed', attempts: CHANNEL_RETRIES + 1, responseStatus: 503 })
    expect(await test.owner.select().from(tables.errorLog)).toMatchObject([{ module: 'desk', scope: 'channels.deliver' }])
    answer = 200
    await resendChannelDelivery(ctx(), channel.id, delivery!.id)
    await runQueuedJobs(ctx())
    ;[delivery] = (await listChannelDeliveries(ctx(), channel.id)).items
    expect(delivery).toMatchObject({ status: 'delivered' })
    await expect(resendChannelDelivery(ctx(), channel.id, delivery!.id)).rejects.toMatchObject({ code: 'CONFLICT' })

    await updateChannel(ctx(), channel.id, { transport: 'slack', name: 'Support', kinds: ['desk.ticket'], enabled: false })
    received.length = 0
    expect(await send('ticket', TICKET)).toEqual({ channels: 0 })
    await sendTestMessage(ctx(), channel.id)
    await runQueuedJobs(ctx())
    expect(received).toHaveLength(1)
    expect(received[0]!.body).toContain('A test message from SHADE')
    expect(received[0]!.body).toContain('https://admin.example/channels')
    expect((await test.owner.select().from(tables.auditLog)).map(entry => entry.action)).toEqual(expect.arrayContaining(['channels.resend', 'channels.test']))
  })

  it('never sends into the server\'s own network', async () => {
    const { channel } = await createChannel(ctx(), { transport: 'webhook', name: 'Inside', url: 'https://inside.example/in', kinds: ['desk.ticket'] })
    await send('ticket', TICKET)
    expect(received).toEqual([])
    expect((await listChannelDeliveries(ctx(), channel.id)).items[0]).toMatchObject({ error: 'The webhook points into the server’s own network, which is not allowed here' })
  })

  it('finds and erases the messages that name a person, and they go with their channel', async () => {
    const { channel } = await createChannel(ctx(), { transport: 'slack', name: 'Support', url: SLACK, kinds: ['desk.ticket'] })
    await send('ticket', { title: 'New ticket', fields: [{ label: 'From', value: 'ann@example.org' }] })
    await send('ticket', { title: 'Another ticket' })
    const found = JSON.stringify(await findPersonalData(ctx(), { email: 'ann@example.org' }))
    expect(found).toContain('New ticket')
    expect(found).not.toContain('Another ticket')
    await erasePersonalData(ctx(), { email: 'ann@example.org' })
    expect((await listChannelDeliveries(ctx(), channel.id)).items.map(item => item.title)).toEqual(['Another ticket'])
    await deleteChannel(ctx(), channel.id)
    expect(await test.owner.select().from(tables.channelDeliveries)).toEqual([])
  })
})
