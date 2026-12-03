import { listAlerts, log, SYSTEM_ACTOR_ID, trace, type ServiceContext } from '@shadestack/core/services'
import { checkAlerts } from '@shadestack/core/testing'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import * as tables from '@shadestack/core/testing'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RATE_LIMITED_REPEAT } from '../../../src/http/middleware/protection.ts'

/* The rate-limit refusals' alert rule, registered where the refusals are recorded (decision 0018, plan F2c). */
describe('the rate-limited alert rule', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'errors.alerts' },
    via: 'cli',
    files: undefined as never,
    rebuild: { request: () => {}, flush: async () => {} }
  })
  const refused = (route: string, at: Date) => test.owner.insert(tables.auditLog)
    .values({ action: 'protection.rate-limited', targetType: 'route', targetId: route, summary: `Refused requests to ${route}`, via: 'admin', createdAt: at })

  it('raises when three clients are refused within an hour, and names how many routes', async () => {
    const now = new Date()
    const before = new Date(now.getTime() - 60_000)
    await checkAlerts(context(), before)
    for (let i = 0; i < RATE_LIMITED_REPEAT.count - 1; i++) await refused('auth.login', new Date(before.getTime() + 1000))
    expect(await checkAlerts(context(), new Date(before.getTime() + 2000))).toEqual([])
    await refused('account.auth.sign-in', new Date(before.getTime() + 3000))
    expect(await checkAlerts(context(), now)).toEqual(['rate-limited'])
    const [alert] = await listAlerts(context())
    expect(alert).toMatchObject({ rule: 'rate-limited', title: { en: 'Repeated refusals for too many requests' }, items: ['3 clients refused for too many requests in the last hour, on 2 routes'] })
  })
})
