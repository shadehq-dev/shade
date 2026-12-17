import '../../../../kernel/events/kept-data.ts'
import '../../../../modules/webhooks/webhooks/server/kept-data.ts'
import '../../../../modules/channels/channels/server/kept-data.ts'
import '../../../../modules/packages/packages/server/kept-data.ts'
import { sql, type SQL } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { erasePersonalData, findPersonalData } from '../../../../features/privacy/server/privacy.ts'
import { mentionsAddress, walkFor } from '../../../../features/privacy/server/mentions.ts'
import { testActor, testContext } from '../../../testing/context.ts'

describe('an address named in stored JSON', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    for (const table of [tables.events, tables.webhookDeliveries, tables.webhookEndpoints, tables.channelDeliveries, tables.channels, tables.moduleBackups, tables.auditLog]) await test.owner.delete(table)
  })

  const ctx = () => testContext(test.db, { actor: testActor('admin', 'Admin') })

  /** The values (JSON) that name `email`, of a set stored as event data. */
  async function matching(email: string, values: unknown[]) {
    await test.owner.insert(tables.events).values(values.map((data, index) => ({ name: 'test.event', source: 'test', subjectType: 't', subjectId: String(index), data })))
    const rows = await test.owner.select({ data: tables.events.data }).from(tables.events).where(mentionsAddress(tables.events.data, email))
    return rows.map(row => row.data)
  }

  it('matches the address where it stands whole, in any form', async () => {
    const whole = [
      { to: 'ann@shop.nl' },
      { to: 'Ann <ann@shop.nl>' },
      { to: 'ann@shop.nl,bob@x.nl' },
      { to: 'bob@x.nl, ann@shop.nl' },
      { note: 'Mail ann@shop.nl.' },
      { note: 'Mail ann@shop.nl. Thanks' },
      { to: 'ANN@Shop.NL' },
      { list: ['x', 'ann@shop.nl'] },
      { nested: { deep: [{ to: '(ann@shop.nl)' }] } },
      { note: 'first\nann@shop.nl' },
      { 'ann@shop.nl': 'key' },
      { a: 'x', b: { 'ann@shop.nl': 1 } },
      ['x', { 'ann@shop.nl': 1 }],
      { to: '%20ann@shop.nl' },
      { to: '%3Cann@shop.nl%3E' },
      { to: 'to=ann@shop.nl' },
      { to: '?email=ann@shop.nl' },
      { to: '/ann@shop.nl' }
    ]
    const near = [
      { to: 'joann@shop.nl' },
      { to: 'ann@shop.nl.evil.org' },
      { to: 'ann@shop.nlx' },
      { to: 'ann@shop.nl-x.org' },
      { to: 'x.ann@shop.nl' },
      { to: 'a+ann@shop.nl' },
      { to: 'ann@shop.nla' },
      { to: 'xann@shop.nl' },
      { to: '_ann@shop.nl_' },
      { to: '%41ann@shop.nl' },
      { to: 'x%2Bann@shop.nl' },
      { to: 'x%2aann@shop.nl' },
      { to: 'a\'ann@shop.nl' },
      { to: 'a#ann@shop.nl' },
      { 'joann@shop.nl': 'key' }
    ]
    const found = await matching('ann@shop.nl', [...whole, ...near])
    expect(found).toHaveLength(whole.length)
    expect(found).toEqual(expect.arrayContaining(whole))
  })

  it('reads an escaped newline as a newline, not as a letter', async () => {
    const found = await matching('ann@shop.nl', [{ note: 'hello\nann@shop.nl' }, { note: 'hellonann@shop.nl' }])
    expect(found).toEqual([{ note: 'hello\nann@shop.nl' }])
  })

  it('takes % _ + and . in an address as themselves', async () => {
    const found = await matching('a_b%c+d.e@shop.nl', [{ to: 'a_b%c+d.e@shop.nl' }, { to: 'aXb%c+d.e@shop.nl' }, { to: 'a_bXc+d.e@shop.nl' }, { to: 'a_b%ccd.e@shop.nl' }, { to: 'a_b%c+dXe@shop.nl' }, { to: 'xa_b%c+d.e@shop.nl' }])
    expect(found).toEqual([{ to: 'a_b%c+d.e@shop.nl' }])
  })

  it('does not treat the address as a pattern', async () => {
    const found = await matching('a.b@shop.nl', [{ to: 'axb@shop.nl' }, { to: 'a.b@shop.nl' }])
    expect(found).toEqual([{ to: 'a.b@shop.nl' }])
  })

  // The look-up takes any string (the person route's own validation is narrower: zod's `email()` refuses most of these), so the
  // characters RFC 5322 allows in a local part, and every one a regex would read as syntax, must stand for themselves.
  it('takes the other characters of a local part as themselves', async () => {
    const address = 'o\'b-c/d{1}|^$*?#&!~=@shop.nl'
    const found = await matching(address, [
      { to: address },
      { to: `Ob <${address}>` },
      { to: `${address},bob@x.nl` },
      { to: address.toUpperCase() },
      { [address]: 'key' },
      { to: 'o\'b-c/d{1}|^$*?#&!~@shop.nl' }, // one character dropped
      { to: 'o\'b-c/d{1}|^$*?#&!~-@shop.nl' }, // one character changed
      { to: 'o\'b-c/d{1}|^$*?#&!=@shop.nl' },
      { to: 'o\'bXc/d{1}|^$*?#&!~=@shop.nl' },
      { to: 'o\'b-cXd{1}|^$*?#&!~=@shop.nl' },
      { to: 'o\'b-c/dd|^$*?#&!~=@shop.nl' }, // `{1}` read as a count
      { to: 'o\'b-c/d{1}X^$*?#&!~=@shop.nl' },
      { to: 'o\'b-c/d{1}|^$*?#&!~=@shop.nl.example.org' }, // a longer domain
      { to: 'o\'b-c/d{1}|^$*?#&!~=@shop.nlx' },
      { to: 'xo\'b-c/d{1}|^$*?#&!~=@shop.nl' }, // a longer local part
      { to: 'b-c/d{1}|^$*?#&!~=@shop.nl' }, // the start of the local part dropped
      { to: 'o\'b-c/d{1}|^$*?#&!~=' },
      { to: 'o' }
    ])
    expect(found).toEqual([
      { to: address },
      { to: `Ob <${address}>` },
      { to: `${address},bob@x.nl` },
      { to: address.toUpperCase() },
      { [address]: 'key' }
    ])
  })

  // One address per character a regex reads as syntax, each with the near-misses it would match if left unescaped.
  it.each([...'\\^$.*+?()[]{}|/-'])('takes %s in an address as itself', async (character) => {
    const address = `a${character}b@shop.nl`
    const found = await matching(address, [
      { to: address },
      { to: `Ann <${address}>` },
      { to: 'ab@shop.nl' },
      { to: 'aab@shop.nl' },
      { to: 'b@shop.nl' },
      { to: 'a@shop.nl' },
      { to: 'aXb@shop.nl' },
      { to: `a${character}${character}b@shop.nl` },
      { to: `a${character}b@shop.nl.example.org` },
      { to: `xa${character}b@shop.nl` }
    ])
    expect(found).toEqual([{ to: address }, { to: `Ann <${address}>` }])
  })

  describe('the text scan before the walk', () => {
    /** Every stored value with the ids `mentionsAddress` and the walk alone find for `email`; values given as strings are JSON text, stored as Postgres reads it. */
    async function both(email: string, values: unknown[]) {
      await test.owner.delete(tables.events)
      for (const [index, value] of values.entries()) {
        const data = typeof value === 'string' ? sql`${value}::jsonb` : sql`${JSON.stringify(value)}::jsonb`
        await test.owner.execute(sql`insert into events (name, source, subject_type, subject_id, data) values ('test.event', 'test', 't', ${String(index)}, ${data})`)
      }
      const ids = async (where: SQL) => (await test.owner.select({ id: tables.events.subjectId }).from(tables.events).where(where)).map(row => Number(row.id)).sort((a, b) => a - b)
      return { scanned: await ids(mentionsAddress(tables.events.data, email)), walked: await ids(walkFor(tables.events.data, email)) }
    }

    const values = [
      { to: 'ann@shop.nl' },
      { to: 'ANN@SHOP.NL' },
      { to: 'Ann@Shop.Nl' },
      { deep: { list: [{ x: [1, { note: 'Write to ann@shop.nl, please' }] }] } },
      { note: 'said "ann@shop.nl" twice' },
      { note: 'path\\ann@shop.nl' },
      { note: 'tab\tann@shop.nl\tend' },
      { note: 'line\r\nann@shop.nl' },
      { 'Ann <ann@shop.nl>': true },
      { 'say "ann@shop.nl"': 1 },
      '{"to": "\\u0061nn@shop.nl"}',
      '{"to": "ann\\u0040shop.nl"}',
      '{"to": "\\u0041NN@SHOP.NL"}',
      '["ann@shop.nl"]',
      '"ann@shop.nl"',
      { to: '%20ann@shop.nl' },
      { to: 'joann@shop.nl' },
      { to: 'ann@shop.nl.evil.org' },
      { to: 'ann@shop.nlx' },
      { to: 'ann@shop' },
      { to: 'ann shop.nl' },
      { n: 42, ok: true, none: null },
      {}
    ]

    it('finds exactly what the walk alone finds', async () => {
      for (const email of ['ann@shop.nl', 'ANN@shop.nl', 'a.b+c@shop.nl', 'émile@shop.nl']) {
        const { scanned, walked } = await both(email, values)
        expect(scanned, email).toEqual(walked)
      }
      // The walk finds these 16 for `ann@shop.nl`; the scan may drop none of them.
      expect((await both('ann@shop.nl', values)).scanned).toEqual([...Array(16).keys()])
    })

    it('finds across case outside ASCII as the walk does', async () => {
      const { scanned, walked } = await both('émile@shop.nl', [{ to: 'ÉMILE@SHOP.NL' }, { to: 'émile@shop.nl' }, { to: 'emile@shop.nl' }])
      expect(scanned).toEqual(walked)
      expect(scanned).toContain(1)
      expect(scanned).not.toContain(2)
    })

    it('leaves the scan out for an address JSON text would escape', async () => {
      for (const email of ['"ann"@shop.nl', 'a\\nn@shop.nl']) {
        const { scanned, walked } = await both(email, [{ to: email }, { to: `<${email}>` }, { to: 'ann@shop.nl' }])
        expect(scanned, email).toEqual(walked)
        expect(scanned, email).toEqual([0, 1])
      }
    })
  })

  it('exports and erases only the events that name the whole address', async () => {
    await test.owner.insert(tables.events).values([
      { name: 'a', source: 'test', subjectType: 't', subjectId: '1', data: { to: 'Ann <ann@shop.nl>' } },
      { name: 'b', source: 'test', subjectType: 't', subjectId: '2', data: { to: 'joann@shop.nl' } },
      { name: 'c', source: 'test', subjectType: 't', subjectId: '3', data: { to: 'ann@shop.nl.example.org' } }
    ])
    const found = await findPersonalData(ctx(), { email: 'ann@shop.nl' })
    expect(found.kinds.find(kind => kind.key === 'events')!.records).toEqual([expect.objectContaining({ name: 'a' })])
    expect((await erasePersonalData(ctx(), { email: 'ann@shop.nl' })).deleted).toMatchObject({ events: 1 })
    expect((await test.owner.select({ name: tables.events.name }).from(tables.events)).map(row => row.name).sort()).toEqual(['b', 'c'])
  })

  it('exports and erases only the webhook deliveries that name the whole address', async () => {
    const [endpoint] = await test.owner.insert(tables.webhookEndpoints).values({ url: 'https://hooks.example.org/x', events: ['test.event'], secretSealed: 'x' }).returning()
    await test.owner.insert(tables.webhookDeliveries).values([
      { endpointId: endpoint!.id, module: 'test', event: 'a', payload: { to: 'Ann <ann@shop.nl>' }, status: 'delivered' },
      { endpointId: endpoint!.id, module: 'test', event: 'b', payload: { to: 'joann@shop.nl' }, status: 'delivered' }
    ])
    const found = await findPersonalData(ctx(), { email: 'ann@shop.nl' })
    expect(found.kinds.find(kind => kind.key === 'webhook-deliveries')!.records).toEqual([expect.objectContaining({ event: 'a' })])
    expect((await erasePersonalData(ctx(), { email: 'ann@shop.nl' })).deleted).toMatchObject({ 'webhook-deliveries': 1 })
    expect((await test.owner.select({ event: tables.webhookDeliveries.event }).from(tables.webhookDeliveries)).map(row => row.event)).toEqual(['b'])
  })

  it('exports and erases only the channel deliveries that name the whole address', async () => {
    const [channel] = await test.owner.insert(tables.channels).values({ name: 'c', transport: 'webhook', target: { url: 'https://hooks.example.org/x' }, kinds: ['test'], secretSealed: 'x' }).returning()
    await test.owner.insert(tables.channelDeliveries).values([
      { channelId: channel!.id, module: 'test', kind: 'a', message: { text: 'Mail ann@shop.nl.' }, status: 'delivered' },
      { channelId: channel!.id, module: 'test', kind: 'b', message: { text: 'Mail ann@shop.nl.evil.org' }, status: 'delivered' }
    ])
    const found = await findPersonalData(ctx(), { email: 'ann@shop.nl' })
    expect(found.kinds.find(kind => kind.key === 'channel-deliveries')!.records).toEqual([expect.objectContaining({ kind: 'a' })])
    expect((await erasePersonalData(ctx(), { email: 'ann@shop.nl' })).deleted).toMatchObject({ 'channel-deliveries': 1 })
    expect((await test.owner.select({ kind: tables.channelDeliveries.kind }).from(tables.channelDeliveries)).map(row => row.kind)).toEqual(['b'])
  })

  it('finds only the plugin backups that name the whole address, and keeps them', async () => {
    await test.owner.insert(tables.moduleBackups).values([
      { module: 'bookings', version: '1', rows: 1, data: { bookings: [{ email: 'Ann <ann@shop.nl>' }] } },
      { module: 'shop', version: '1', rows: 1, data: { orders: [{ email: 'joann@shop.nl' }] } }
    ])
    const found = await findPersonalData(ctx(), { email: 'ann@shop.nl' })
    expect(found.kinds.find(kind => kind.key === 'plugin-backups')!.records).toEqual([expect.objectContaining({ plugin: 'bookings' })])
    expect((await erasePersonalData(ctx(), { email: 'ann@shop.nl' })).kept).toEqual({ 'plugin-backups': 1 })
    expect(await test.owner.$count(tables.moduleBackups)).toBe(2)
  })
})
