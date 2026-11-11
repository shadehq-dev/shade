import type { ServiceContext } from '../../../kernel/context.ts'
import * as z from 'zod'
import { derivedLinesOf, registerCapability } from '../../../kernel/plugins/capabilities/index.ts'
import { registerManifestPart } from '../../../kernel/plugins/manifest-parts.ts'
import type { Payment } from '../shared/payments.ts'
import { registerPaymentHandler, unregisterPaymentHandler } from './payments.ts'

declare module '../../../kernel/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * Payments the plugin started (`createCheckout` with the plugin's own context): `onStatus` runs for every change
     * the provider reports (paid, failed, expired…). Throwing makes the provider retry the webhook (decision 0010).
     * It acts as the plugin's own actor, with what `uses` lists (decision 0008).
     */
    payments?: { onStatus: (ctx: ServiceContext, payment: Payment) => Promise<void> }
  }
}

/** The plugins whose handlers this feature part registered, so a new load can forget them. */
let registered: string[] = []

registerManifestPart({
  key: 'payments',
  reset: () => {
    for (const source of registered) unregisterPaymentHandler(source)
    registered = []
  },
  register: (plugin) => {
    if (!plugin.payments) return
    registerPaymentHandler(plugin.name, plugin.payments.onStatus)
    registered.push(plugin.name)
  },
  // A payments handler needs the payments capability.
  capabilityLines: plugin => (plugin.payments ? { payments: ['onStatus'] } : {})
})

// The payments capability (decision 0010 point 6): createCheckout, getPaymentById, cancelPayment, refundPayment and the
// payments part's onStatus, each on the plugin's own payments only.
// Trusted plugins only; the payments service is set up before a plugin with it is switched on.
registerCapability<Record<string, never>>({
  name: 'payments',
  feature: 'payments',
  settings: 'payments',
  allowedFor: 'trusted',
  params: z.strictObject({}),
  lines: plugin => derivedLinesOf(plugin, 'payments'),
  canBeOptional: true,
  available: () => true
})
