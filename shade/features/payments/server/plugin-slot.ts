import type { ServiceContext } from '../../../platform/context'
import { registerPluginSlot } from '../../../platform/plugins/slots'
import type { Payment } from '../shared/payments'
import { registerPaymentHandler } from './payments'

declare module '../../../platform/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * Payments the plugin started (`createCheckout` with `source: <plugin name>`): `onStatus` runs for every change
     * the provider reports (paid, failed, expired…). Throwing makes the provider retry the webhook (decision 0012).
     */
    payments?: { onStatus: (ctx: ServiceContext, payment: Payment) => Promise<void> }
  }
}

registerPluginSlot({
  key: 'payments',
  register: (plugin) => {
    if (plugin.payments) registerPaymentHandler(plugin.name, plugin.payments.onStatus)
  }
})
