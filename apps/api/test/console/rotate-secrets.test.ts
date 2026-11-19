import { describe, expect, it } from 'vitest'
import { runRotateSecrets, type RotateSecretsDeps } from '../../src/console/rotate-secrets.ts'
import type { RotateSecretsResult } from '@shadestack/core/services'

/* `node console/rotate-secrets.mjs [--batch-size <n>]` (decision 0003 point 12): seals everything again with APP_SECRET. */
describe('the rotate-secrets command', () => {
  const none = { resealed: 0, unreadable: 0, skipped: 0 }
  const done: RotateSecretsResult = {
    keyId: 'a1b2c3d4',
    stores: { pluginSettings: { ...none, resealed: 3 }, providers: { ...none, resealed: 1 }, webhooks: none, channels: none, twoFactor: { ...none, resealed: 2 }, oauthTokens: none },
    plugins: [{ plugin: 'fleet', resealed: 4, error: null }],
    complete: true
  }

  function deps(result: RotateSecretsResult = done) {
    const sizes: number[] = []
    const out: string[] = []
    const real: RotateSecretsDeps = {
      rotate: async (batchSize) => {
        sizes.push(batchSize)
        return result
      },
      out: line => void out.push(line)
    }
    return { real, sizes, out }
  }

  it('reports the counts per store and plugin, and says APP_SECRET_PREVIOUS can go when nothing is left', async () => {
    const run = deps()
    expect(await runRotateSecrets([], run.real)).toBe(0)
    expect(run.sizes).toEqual([100])
    expect(run.out).toEqual([
      'Current key: a1b2c3d4.',
      'Plugins\' secret settings: 3 sealed again.',
      'Providers\' secrets (email, user accounts…): 1 sealed again.',
      'Webhook signing secrets: 0 sealed again.',
      'Channels\' addresses and tokens: 0 sealed again.',
      'Team members\' two-factor secrets: 2 sealed again.',
      'Plugins\' OAuth2 tokens: 0 sealed again.',
      'The fleet plugin: 4 sealed again.',
      'Everything is sealed with APP_SECRET. Remove APP_SECRET_PREVIOUS from every container\'s environment and restart them; keep the old secret with the backups made before today.'
    ])
  })

  it('exits with 2 and says to keep APP_SECRET_PREVIOUS while a value no key opens or a failed plugin is left', async () => {
    const run = deps({ ...done, stores: { ...done.stores, providers: { resealed: 0, unreadable: 1, skipped: 0 } }, plugins: [{ plugin: 'fleet', resealed: null, error: 'its table is gone' }], complete: false })
    expect(await runRotateSecrets(['--batch-size', '20'], run.real)).toBe(2)
    expect(run.sizes).toEqual([20])
    expect(run.out).toContain('Providers\' secrets (email, user accounts…): 0 sealed again, 1 no key opens (to be entered again).')
    expect(run.out).toContain('The fleet plugin failed: its table is gone')
    expect(run.out.at(-1)).toMatch(/^Not everything is sealed with APP_SECRET yet: keep APP_SECRET_PREVIOUS/)
  })

  it('refuses anything else with the usage, before it seals anything', async () => {
    for (const argv of [['now'], ['--batch-size', '0'], ['--batch-size', 'many'], ['--force']]) {
      const run = deps()
      expect(await runRotateSecrets(argv, run.real), argv.join(' ')).toBe(1)
      expect(run.sizes).toEqual([])
      expect(run.out).toEqual(['usage: rotate-secrets [--batch-size <n>]'])
    }
  })
})
