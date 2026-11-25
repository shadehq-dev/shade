import { describe, expect, it } from 'vitest'
import { alertRuleNames, registerAlertRule } from '../../../../features/errors/server/alerts.ts'
import '../../../../exports/core.ts'
import { fileURLToPath } from 'node:url'
import { loadPlugins, validatePlugin } from '../../../../exports/plugins-all.ts'
import type { ShadePlugin } from '../../../../kernel/plugins/define.ts'

/* The security alerts' rules register themselves, with their texts (review foundation 9, plan F2c). */
describe('the security alerts\' rules', () => {
  it('are what core\'s parts register: the API adds rate-limited', () => {
    expect(alertRuleNames().sort()).toEqual(['account-roles', 'admins', 'backups', 'email-suppressed', 'failed-sign-ins', 'feature-health', 'limits', 'new-error', 'new-token', 'outside-service', 'permission-refusals', 'plugin-health', 'plugin-refusals', 'plugins', 'programs'])
  })

  it('refuse a name registered twice, and a name that is not lowercase words and hyphens', () => {
    const rule = { name: 'backups', mode: 'raised' as const, title: { en: 'B', nl: 'B' }, help: { en: 'B', nl: 'B' } }
    expect(() => registerAlertRule(rule)).toThrow('registered twice')
    expect(() => registerAlertRule({ ...rule, name: 'Not A Name' })).toThrow('Invalid alert rule name')
  })

  it('take a plugin\'s rules as <plugin>:<name>, a burst of its own audit action, and forget them when the plugins load again', async () => {
    const pluginsDir = fileURLToPath(new URL('../../../testing/fixtures/plugins', import.meta.url))
    const rule = { name: 'webhook-refused', title: { en: 'Refused', nl: 'Geweigerd' }, help: { en: 'Many', nl: 'Veel' }, burst: { action: 'alert-probe.webhook-refused', count: 5, windowMinutes: 15 } }
    const plugin: ShadePlugin = { name: 'alert-probe', version: '1.0.0', description: 'Alerts', alerts: { rules: [rule] } }
    await loadPlugins([plugin], { db: {} as never, migrate: false, pluginsDir })
    expect(alertRuleNames()).toContain('alert-probe:webhook-refused')
    await loadPlugins([], { db: {} as never, migrate: false, pluginsDir })
    expect(alertRuleNames()).not.toContain('alert-probe:webhook-refused')
    expect(() => validatePlugin({ ...plugin, alerts: { rules: [{ ...rule, name: 'Bad', burst: { action: 'other-probe.x', count: 0, windowMinutes: 0 } }] } })).toThrow(/not a rule name[\s\S]*own audit actions[\s\S]*count[\s\S]*windowMinutes/)
    expect(() => validatePlugin({ ...plugin, alerts: { rules: [{ ...rule, title: { en: 'Only English' } as never }] } })).toThrow(/English \(en\) and a Dutch \(nl\)/)
  })
})
