import { describe, expect, it } from 'vitest'
import { alertRuleNames, registerAlertRule } from '../../../../features/errors/server/alerts.ts'
import '../../../../exports/core.ts'

/* The security alerts' rules register themselves, with their texts (review foundation 9, plan F2c). */
describe('the security alerts\' rules', () => {
  it('are what core\'s parts register: the API adds rate-limited', () => {
    expect(alertRuleNames().sort()).toEqual(['admins', 'backups', 'email-suppressed', 'failed-sign-ins', 'feature-health', 'limits', 'new-error', 'new-token', 'outside-service', 'permission-refusals', 'plugin-health', 'plugin-refusals', 'plugins', 'programs', 'user-roles'])
  })

  it('refuse a name registered twice, and a name that is not lowercase words and hyphens', () => {
    const rule = { name: 'backups', mode: 'raised' as const, title: { en: 'B', nl: 'B' }, help: { en: 'B', nl: 'B' } }
    expect(() => registerAlertRule(rule)).toThrow('registered twice')
    expect(() => registerAlertRule({ ...rule, name: 'Not A Name' })).toThrow('Invalid alert rule name')
  })
})
