import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { OutgoingEmail } from '../../../../kernel/ports.ts'
import { updateEmailSettings } from '../../../../features/email/server/email.ts'
import { sendDueNotifications, testInstance, type TestInstance } from '../../../../plugin-sdk/testing.ts'
import probe, { appointmentBooked } from '../../../testing/fixtures/plugins/notify-probe/plugin.ts'

/* The `notify-probe` fixture (decision 0002 point 2): a plugin's planned notification through the public SDK. */

describe('notify-probe: a reminder a plugin plans', () => {
  let instance: TestInstance
  const sent: OutgoingEmail[] = []
  const mail = { send: async (message: OutgoingEmail) => void sent.push(message) }
  beforeAll(async () => {
    instance = await testInstance([probe], { context: () => ({ mail }) })
    await updateEmailSettings(instance.ctx(), { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@voorbeeld.test', smtp: { host: 'smtp.voorbeeld.test', port: 587, secure: false, username: '' } })
  })
  afterAll(async () => {
    await instance.close()
  })

  it('sends the reminder once it is due, at the moved appointment\'s time', async () => {
    const at = new Date('2026-12-10T10:00:00Z')
    await appointmentBooked(instance.ctx(), { id: 'a1', email: 'ann@example.org', at })
    // Moved an hour later: one reminder, at the new time.
    await appointmentBooked(instance.ctx(), { id: 'a1', email: 'ann@example.org', at: new Date('2026-12-10T11:00:00Z') })
    expect(await sendDueNotifications(instance.ctx(), new Date('2026-12-09T10:30:00Z'))).toMatchObject({ sent: 0 })
    expect(await sendDueNotifications(instance.ctx(), new Date('2026-12-09T11:00:00Z'))).toMatchObject({ sent: 1 })
    expect(sent).toMatchObject([{ to: ['ann@example.org'], subject: 'Je afspraak morgen', text: 'Tot morgen om 11:00.' }])
  })
})
