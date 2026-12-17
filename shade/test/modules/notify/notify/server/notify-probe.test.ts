import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { OutgoingEmail } from '../../../../../kernel/ports.ts'
import { updateEmailSettings } from '../../../../../modules/email/email/server/email.ts'
import { sendDueNotifications, testInstance, type TestInstance } from '../../../../../module-sdk/testing.ts'
import probe, { appointmentBooked } from '../../../../testing/fixtures/modules/notify-probe/module.ts'

/* The `notify-probe` fixture (decision 0002 point 2): a module's planned notification through the public SDK. */

describe('notify-probe: a reminder a module plans', () => {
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
    // The appointment is days out, so its reminder (the day before) is still to come and is planned, not sent at once.
    const day = 24 * 60 * 60_000
    const at = new Date(Date.now() + 2 * day)
    await appointmentBooked(instance.ctx(), { id: 'a1', email: 'ann@example.org', at })
    // Moved an hour later: one reminder, at the new time.
    const moved = new Date(at.getTime() + 60 * 60_000)
    await appointmentBooked(instance.ctx(), { id: 'a1', email: 'ann@example.org', at: moved })
    const due = new Date(moved.getTime() - day)
    expect(await sendDueNotifications(instance.ctx(), new Date(due.getTime() - 30 * 60_000))).toMatchObject({ sent: 0 })
    expect(await sendDueNotifications(instance.ctx(), due)).toMatchObject({ sent: 1 })
    expect(sent).toMatchObject([{ to: ['ann@example.org'], subject: 'Je afspraak morgen', text: `Tot morgen om ${moved.toISOString().slice(11, 16)}.` }])
  })
})
