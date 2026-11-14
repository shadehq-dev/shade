import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pluginOfContext, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { log } from '../../../../kernel/log.ts'
import { definePlugin, type AnyPlugin } from '../../../../kernel/plugins/define.ts'
import { trace } from '../../../../kernel/trace.ts'
import { createVault, type Vault } from '../../../../kernel/vault.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { rotateSecrets, secretsRotationStatus } from '../../../../features/plugin-manager/server/secrets-rotation.ts'
import { plugins as pluginsTable } from '../../../../features/plugin-manager/server/plugins.sql.ts'
import { providerSettings } from '../../../../features/providers/server/providers.sql.ts'
import { webhookEndpoints } from '../../../../features/webhooks/server/webhooks.sql.ts'

const OLD = 'the-app-secret-before-the-rotation'
const NEW = 'the-app-secret-after-the-rotation!'
const PURPOSE = 'shade:plugin-settings'

/*
 * Rotating APP_SECRET (decision 0003 point 12): `rotate-secrets` seals core's stores and the plugins' own values again
 * with the current key, and the admin's status counts what is left.
 */
describe.skipIf(!TEST_DATABASE_URL)('rotating APP_SECRET', () => {
  let test: TestDatabase
  const old = createVault(OLD, PURPOSE)
  const rotated = createVault(NEW, PURPOSE, [OLD])
  const keys = { current: NEW, previous: [OLD] }

  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (vault: Vault, actor: ServiceContext['actor'] = { id: SYSTEM_ACTOR_ID, role: 'system', name: 'system: rotate-secrets' }): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor,
    via: 'cli',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    vault
  })

  /** Core's stores, sealed with the old key: two plugins' settings, a provider and a webhook address. */
  async function sealedWithTheOldKey() {
    await test.db.insert(pluginsTable).values([
      { name: 'probe-a', secrets: { apiKey: old.seal('key-a'), other: old.seal('other-a') } },
      { name: 'probe-b', secrets: { apiKey: old.seal('key-b') } },
      { name: 'probe-c', secrets: {} }
    ])
    await test.db.insert(providerSettings).values({ name: 'email', secrets: { password: old.seal('smtp-password') } })
    await test.db.insert(webhookEndpoints).values({ url: 'https://hooks.example.org/in', events: ['probe.done'], secretSealed: old.seal('whsec_abc') })
  }

  /** A plugin keeping sealed tokens in a table of its own, as the fleet plugin will. */
  async function pluginWithItsOwnTable(): Promise<AnyPlugin> {
    await test.db.execute(sql`create table probe_tokens (id int primary key, token text not null)`)
    await test.db.execute(sql`insert into probe_tokens values (1, ${old.seal('token-1')}), (2, ${old.seal('token-2')})`)
    return definePlugin({
      name: 'probe-fleet',
      version: '1.0.0',
      description: 'Keeps sealed tokens in a table of its own',
      onSecretsRotated: async (ctx) => {
        expect(pluginOfContext(ctx)).toBe('probe-fleet')
        const rows = await ctx.db.execute<{ id: number, token: string }>(sql`select id, token from probe_tokens order by id`)
        let resealed = 0
        for (const row of rows) {
          if (ctx.vault!.isCurrent(row.token)) continue
          await ctx.db.execute(sql`update probe_tokens set token = ${ctx.vault!.reseal(row.token)} where id = ${row.id}`)
          resealed++
        }
        return resealed
      }
    })
  }

  it('seals core\'s stores and the plugins\' own values again, once, and audits it as the system', async () => {
    await sealedWithTheOldKey()
    const fleet = await pluginWithItsOwnTable()
    const broken = definePlugin({ name: 'probe-broken', version: '1.0.0', description: 'Fails to seal again', onSecretsRotated: async () => {
      throw new Error('its table is gone')
    } })
    const ctx = context(rotated)
    expect(await secretsRotationStatus(ctx, keys)).toEqual({ previousKeys: 1, oldValues: 5, finished: false })

    const result = await rotateSecrets(ctx, { keys, plugins: [fleet, broken, definePlugin({ name: 'probe-quiet', version: '1.0.0', description: 'Seals nothing' })], batchSize: 1 })
    expect(result.stores).toEqual({
      pluginSettings: { resealed: 3, unreadable: 0, skipped: 0 },
      providers: { resealed: 1, unreadable: 0, skipped: 0 },
      webhooks: { resealed: 1, unreadable: 0, skipped: 0 },
      twoFactor: { resealed: 0, unreadable: 0, skipped: 0 }
    })
    expect(result.plugins).toEqual([
      { plugin: 'probe-fleet', resealed: 2, error: null },
      { plugin: 'probe-broken', resealed: null, error: 'its table is gone' }
    ])
    // Core's count is zero, but a plugin failed: the run did not finish, so the status still says to run it.
    expect(result.complete).toBe(false)
    expect(await secretsRotationStatus(ctx, keys)).toEqual({ previousKeys: 1, oldValues: 0, finished: false })

    // Everything opens with the new key alone now.
    const fresh = createVault(NEW, PURPOSE)
    const [a] = await test.db.select().from(pluginsTable).where(sql`${pluginsTable.name} = 'probe-a'`)
    expect(fresh.open(a!.secrets.apiKey!)).toBe('key-a')
    const [email] = await test.db.select().from(providerSettings)
    expect(fresh.open(email!.secrets.password!)).toBe('smtp-password')
    const [endpoint] = await test.db.select().from(webhookEndpoints)
    expect(fresh.open(endpoint!.secretSealed)).toBe('whsec_abc')
    const tokens = await test.db.execute<{ token: string }>(sql`select token from probe_tokens order by id`)
    expect(tokens.map(row => fresh.open(row.token))).toEqual(['token-1', 'token-2'])

    const [entry] = (await listAudit(context(rotated, { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }), { action: 'secrets.rotate' })).items
    expect(entry).toMatchObject({ actorName: 'system: rotate-secrets', via: 'cli', summary: 'Sealed 7 stored secrets again with the current APP_SECRET', meta: { keyId: rotated.keyId } })
    expect(JSON.stringify(entry)).not.toContain('key-a')

    // A second run seals nothing again.
    const again = await rotateSecrets(ctx, { keys, plugins: [fleet], batchSize: 1 })
    expect(Object.values(again.stores).every(count => count.resealed === 0)).toBe(true)
    expect(again.plugins).toEqual([{ plugin: 'probe-fleet', resealed: 0, error: null }])
    // That run left nothing: it is recorded as finished with the current key.
    expect(again.complete).toBe(true)
    expect(await secretsRotationStatus(ctx, keys)).toEqual({ previousKeys: 1, oldValues: 0, finished: true })
    // A newer APP_SECRET: finished with the one before is not finished with it.
    const NEWER = 'the-app-secret-after-the-next-rotation'
    const next = { current: NEWER, previous: [NEW] }
    expect(await secretsRotationStatus(context(createVault(NEWER, PURPOSE, [NEW])), next)).toEqual({ previousKeys: 1, oldValues: 5, finished: false })
  })

  it('leaves a value no key opens as it is, and counts it', async () => {
    await test.db.insert(providerSettings).values({ name: 'email', secrets: { password: createVault('a-secret-nobody-has-any-more-at-all', PURPOSE).seal('lost') } })
    const result = await rotateSecrets(context(rotated), { keys, plugins: [] })
    expect(result.stores.providers).toEqual({ resealed: 0, unreadable: 1, skipped: 0 })
    expect(result.complete).toBe(false)
    expect(await secretsRotationStatus(context(rotated), keys)).toEqual({ previousKeys: 1, oldValues: 1, finished: false })
  })

  it('is for the system and admins only, with a vault that seals with APP_SECRET', async () => {
    const editor = context(rotated, { id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Ed' })
    await expect(rotateSecrets(editor, { keys, plugins: [] })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(secretsRotationStatus(editor, keys)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(rotateSecrets(context(old), { keys, plugins: [] })).rejects.toThrow('does not seal with APP_SECRET')
    expect(await secretsRotationStatus(context(createVault(NEW, PURPOSE)), { current: NEW, previous: [] })).toEqual({ previousKeys: 0, oldValues: 0, finished: false })
  })
})
