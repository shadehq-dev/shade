import { defineModule, notify, type ServiceContext } from '@shadestack/module-sdk/server'

/**
 * A fixture of core's tests (decision 0002 point 2, decision 0013 point 20): notify as an appointments module uses it.
 * A booking plans its reminder for the day before, keyed by the appointment, so moving the appointment moves the
 * reminder; core sends it when it is due. No instance ever has it.
 */
export default defineModule({
  name: 'notify-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a plugin that notifies.',
  capabilities: { notify: { methods: ['email'] } }
})

const day = 24 * 60 * 60_000

/** The appointment is booked (or moved): its reminder goes the day before. */
export async function appointmentBooked(ctx: ServiceContext, appointment: { id: string, email: string, at: Date }): Promise<void> {
  const time = appointment.at.toISOString().slice(11, 16)
  await notify(ctx, { to: { email: appointment.email }, subject: 'Je afspraak morgen', text: `Tot morgen om ${time}.` }, { key: `reminder:${appointment.id}`, at: new Date(appointment.at.getTime() - day) })
}
