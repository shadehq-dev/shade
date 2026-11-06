import { describe, expect, it } from 'vitest'
import { registeredAlertRules } from '../../../../features/errors/server/alerts'
import { ALERT_RULES } from '../../../../features/errors/shared/errors'
import '../../../../exports/core'

describe('the security alerts\' rules (review foundation 9)', () => {
  it('each have a check, registered by the part whose records it reads', () => {
    expect(registeredAlertRules().sort()).toEqual([...ALERT_RULES].sort())
  })
})
