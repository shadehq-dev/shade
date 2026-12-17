import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { moduleOfContext, type ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { defineModule, type AnyModule } from '../../../../../kernel/modules/define.ts'
import { createVault, type Vault } from '../../../../../kernel/vault.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { rotateSecrets, secretsRotationStatus } from '../../../../../modules/packages/packages/server/secrets-rotation.ts'
import { modules as modulesTable } from '../../../../../modules/packages/packages/server/modules.sql.ts'
import { providerSettings } from '../../../../../kernel/providers/providers.sql.ts'
import { webhookEndpoints } from '../../../../../modules/webhooks/webhooks/server/webhooks.sql.ts'
// The webhooks and channels parts register their secrets bridges with the packages module (RS9g), so their old
// sealed values count and reseal here.
import '../../../../../modules/webhooks/webhooks/server/bridge.ts'
import '../../../../../modules/channels/channels/server/bridge.ts'
import { testContext } from '../../../../testing/context.ts'

const OLD = 'the-app-secret-before-the-rotation'
const NEW = 'the-app-secret-after-the-rotation!'
const PURPOSE = 'shade:plugin-settings'

/*
 * Rotating APP_SECRET (decision 0007 point 12): `rotate-secrets` seals core's stores and the modules' own values again
 * with the current key, and the admin's status counts what is left.
 */
describe('rotating APP_SECRET', () => {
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

  const context = (vault: Vault, actor: ServiceContext['actor'] = { id: SYSTEM_ACTOR_ID, role: 'system', name: 'system: rotate-secrets' }): ServiceContext => testContext(test.db, {
    actor,
    via: 'cli',
    vault
  })

  /** Core's stores, sealed with the old key: two modules' settings, a provider and a webhook address. */
  async function sealedWithTheOldKey() {
    await test.owner.insert(modulesTable).values([
      { name: 'probe-a', secrets: { apiKey: old.seal('key-a'), other: old.seal('other-a') } },
      { name: 'probe-b', secrets: { apiKey: old.seal('key-b') } },
      { name: 'probe-c', secrets: {} }
    ])
    await test.owner.insert(providerSettings).values({ name: 'email', secrets: { password: old.seal('smtp-password') } })
    await test.owner.insert(webhookEndpoints).values({ url: 'https://hooks.example.org/in', events: ['probe.done'], secretSealed: old.seal('whsec_abc') })
  }

  /** A module keeping sealed tokens in a table of its own, as the fleet module will. */
  async function moduleWithItsOwnTable(): Promise<AnyModule> {
    await test.owner.execute(sql`create table probe_tokens (id int primary key, token text not null)`)
    await test.owner.execute(sql`insert into probe_tokens values (1, ${old.seal('token-1')}), (2, ${old.seal('token-2')})`)
    return defineModule({
      name: 'probe-fleet',
      version: '1.0.0',
      description: 'Keeps sealed tokens in a table of its own',
      onSecretsRotated: async (ctx) => {
        expect(moduleOfContext(ctx)).toBe('probe-fleet')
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

  it('seals core\'s stores and the modules\' own values again, once, and audits it as the system', async () => {
    await sealedWithTheOldKey()
    const fleet = await moduleWithItsOwnTable()
    const broken = defineModule({ name: 'probe-broken', version: '1.0.0', description: 'Fails to seal again', onSecretsRotated: async () => {
      throw new Error('its table is gone')
    } })
    const ctx = context(rotated)
    expect(await secretsRotationStatus(ctx, keys)).toEqual({ previousKeys: 1, oldValues: 5, finished: false })

    const result = await rotateSecrets(ctx, { keys, plugins: [fleet, broken, defineModule({ name: 'probe-quiet', version: '1.0.0', description: 'Seals nothing' })], batchSize: 1 })
    expect(result.stores).toEqual({
      moduleSettings: { resealed: 3, unreadable: 0, skipped: 0 },
      providers: { resealed: 1, unreadable: 0, skipped: 0 },
      webhooks: { resealed: 1, unreadable: 0, skipped: 0 },
      channels: { resealed: 0, unreadable: 0, skipped: 0 },
      twoFactor: { resealed: 0, unreadable: 0, skipped: 0 },
      oauthTokens: { resealed: 0, unreadable: 0, skipped: 0 }
    })
    expect(result.plugins).toEqual([
      { plugin: 'probe-fleet', resealed: 2, error: null },
      { plugin: 'probe-broken', resealed: null, error: 'its table is gone' }
    ])
    // Core's count is zero, but a module failed: the run did not finish, so the status still says to run it.
    expect(result.complete).toBe(false)
    expect(await secretsRotationStatus(ctx, keys)).toEqual({ previousKeys: 1, oldValues: 0, finished: false })

    // Everything opens with the new key alone now.
    const fresh = createVault(NEW, PURPOSE)
    const [a] = await test.owner.select().from(modulesTable).where(sql`${modulesTable.name} = 'probe-a'`)
    expect(fresh.open(a!.secrets.apiKey!)).toBe('key-a')
    const [email] = await test.owner.select().from(providerSettings)
    expect(fresh.open(email!.secrets.password!)).toBe('smtp-password')
    const [endpoint] = await test.owner.select().from(webhookEndpoints)
    expect(fresh.open(endpoint!.secretSealed)).toBe('whsec_abc')
    const tokens = await test.owner.execute<{ token: string }>(sql`select token from probe_tokens order by id`)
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
    await test.owner.insert(providerSettings).values({ name: 'email', secrets: { password: createVault('a-secret-nobody-has-any-more-at-all', PURPOSE).seal('lost') } })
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
