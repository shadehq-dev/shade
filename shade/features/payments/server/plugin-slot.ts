import type { ServiceContext } from '../../../platform/context'
import { registerPluginSlot } from '../../../platform/plugins/slots'
import type { Payment } from '../shared/payments'
import { registerPaymentHandler, unregisterPaymentHandler } from './payments'

declare module '../../../platform/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * Payments the plugin started (`createCheckout` with `source: <plugin name>`): `onStatus` runs for every change
     * the provider reports (paid, failed, expired…). Throwing makes the provider retry the webhook (decision 0010).
     * It acts as the plugin's own actor, with what `uses` lists (decision 0008).
     */
    payments?: { onStatus: (ctx: ServiceContext, payment: Payment) => Promise<void> }
  }
}

/** The plugins whose handlers this slot registered, so a new load can forget them. */
let registered: string[] = []

registerPluginSlot({
  key: 'payments',
  reset: () => {
    for (const source of registered) unregisterPaymentHandler(source)
    registered = []
  },
  register: (plugin) => {
    if (!plugin.payments) return
    registerPaymentHandler(plugin.name, plugin.payments.onStatus)
    registered.push(plugin.name)
  }
})
