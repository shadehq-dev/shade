import type * as z from 'zod'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { createRegistry } from '../../../kernel/registry.ts'
import type { EmailMessage } from '../../email/server/index.ts'
import { providerStatus } from '../../providers/server/index.ts'

/*
 * Notify's notification methods (decision 0049 point 9.6): the ways a notification reaches a person. Each notification method names the
 * provider behind it in the provider registry (`registerProviderSetup`: email, later an SMS or WhatsApp provider with
 * its first plugin), and is usable only while that provider is ready (configured and on). Email is the first notification method
 * (`email-method.ts`), the one a person needs no opt-in for: the plugin writes to the address they gave it. Every other
 * notification method needs the person's own opt-in (`preferences.ts`), and is used only for a person who chose it.
 */

/** Whom a notification method reaches: the person a plugin addressed, by the address they gave it. */
export interface NotifyPerson {
  email: string
}

/** One message on its way through one notification method. */
export interface MethodDelivery {
  /** The plugin the message is from (its source in the notification method's log). */
  plugin: string
  /** The person's address on this notification method (`NotificationMethod.addressOf`). */
  to: string
  subject: string
  text: string
  replyTo?: string
  /** Only with a message sent at once, and only on a notification method that carries files. */
  attachments?: z.input<typeof EmailMessage>['attachments']
}

/** How a notification method answered: sent, or not and why (a blocked address, the day's limit). */
export type MethodOutcome = 'sent' | 'suppressed' | 'limited'

export interface NotificationMethod {
  /** `email`; a plugin's capability names it in `notify.methods`. Lowercase letters, digits and `-`. */
  name: string
  /** The provider behind it, by its name in the provider registry: the notification method is usable while that one is ready. */
  provider: string
  /** Whether a person must opt in before it is used for them (every notification method but email). */
  needsOptIn: boolean
  /** The person's address on this notification method, or null when it can't reach them. */
  addressOf: (person: NotifyPerson) => string | null
  /** Sends; throws a ShadeError when it refuses (not set up, an odd message): the notification fails visibly. */
  send: (ctx: ServiceContext, delivery: MethodDelivery) => Promise<MethodOutcome>
}

/** A notification method's name, as a capability declares it. */
export const METHOD_NAME = /^[a-z][a-z0-9-]{0,39}$/

const methods = createRegistry<NotificationMethod>('notification method', 'replace')

/** Adds a notification method (email's own module; later a provider's). Registering a name again replaces it. */
export function registerNotificationMethod(method: NotificationMethod): void {
  if (!METHOD_NAME.test(method.name)) throw new Error(`A notification method's name is lowercase letters, digits and -: "${method.name}"`)
  methods.register(method.name, method)
}

/** Removes a notification method (tests). */
export function unregisterNotificationMethod(name: string): void {
  methods.unregister(name)
}

export function notificationMethod(name: string): NotificationMethod | undefined {
  return methods.get(name)
}

export function notificationMethodNames(): string[] {
  return methods.names()
}

/** Whether a notification method is registered and its provider ready now. */
export async function isMethodReady(db: DbOrTx, name: string): Promise<boolean> {
  const method = methods.get(name)
  return !!method && (await providerStatus(db, method.provider)).ready
}
