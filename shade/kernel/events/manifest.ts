import { registerManifestPart } from '../modules/manifest-parts.ts'
import { forgetModuleEvents, isEventDataSchema, registerModuleEvent, type EventAuditLine, type EventDataSchema } from './catalog.ts'
// The manifest part `on` and the subscribe capability: modules' subscriptions (decision 0014 point 5).
import './module-subscriptions.ts'

/*
 * The manifest part `emits` (decision 0014 points 2 and 9): the events a module publishes, each declared once, with
 * what it means, its data's shape and its external view. Other modules hear them in `on`, webhooks send their external
 * view (each a line of the `webhooks` capability).
 */

/** One of a module's events, under its name in `emits` (`order.paid`, emitted as `<module>.order.paid`). */
export interface ModuleEventDeclaration {
  /** What it means, in English. */
  description: string
  /** The data's shape (a zod schema), checked when it is emitted; any JSON when left out. */
  data?: EventDataSchema
  /**
   * What webhooks send of it: a zod schema of the public shape (a zod object leaves out what it doesn't name), or
   * `true` for the data as it is. Not sent to webhooks when left out.
   */
  external?: EventDataSchema | true
  /** The external view holds personal data: shown on the consent of a webhook address that takes it. */
  personal?: true
  /**
   * The event's audit line (experimental, RS4c; decision 0019 point 9): emitted, the bus records one audit entry for
   * it in the change's transaction, as a core event's does. `false` declares the event deliberately unaudited.
   */
  audit?: EventAuditLine | false
}

declare module '../modules/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadeModule<N extends string = string> {
    /**
     * The events it publishes (decision 0014): `{ 'order.paid': { description, data?, external?, personal? } }`, each
     * emitted with `emit(ctx, 'order.paid', subject, data)` in the transaction of its change, as `<module>.order.paid`.
     * Trusted modules only.
     */
    emits?: Record<string, ModuleEventDeclaration>
  }
}

/** An event's name in its module: lowercase words joined by dots, at least a thing and a verb (`order.paid`). */
const EMITTED_NAME = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/
const DECLARATION_KEYS = ['description', 'data', 'external', 'personal', 'audit']

registerManifestPart({
  key: 'emits',
  validate: (plugin, problems) => {
    const emits = (plugin as { emits?: unknown }).emits
    if (emits === undefined) return
    if (!emits || typeof emits !== 'object' || Array.isArray(emits)) {
      problems.push('emits must be { \'<thing>.<verb>\': { description, data?, external?, personal? } }')
      return
    }
    for (const [name, value] of Object.entries(emits)) {
      if (!EMITTED_NAME.test(name) || name.length > 60) problems.push(`emits: "${name}" is not an event's name: lowercase words joined by dots, such as order.paid`)
      const declaration = value as Record<string, unknown> | null
      if (!declaration || typeof declaration !== 'object' || Array.isArray(declaration)) {
        problems.push(`emits: "${name}" must be { description, data?, external?, personal? }`)
        continue
      }
      const extra = Object.keys(declaration).filter(key => !DECLARATION_KEYS.includes(key))
      if (extra.length) problems.push(`emits: "${name}" has keys SHADE does not know: ${extra.join(', ')}`)
      if (typeof declaration.description !== 'string' || !declaration.description.trim() || declaration.description.length > 200) problems.push(`emits: "${name}" needs a description of at most 200 characters`)
      if (declaration.data !== undefined && !isEventDataSchema(declaration.data)) problems.push(`emits: "${name}"'s data must be a zod schema`)
      if (declaration.external !== undefined && declaration.external !== true && !isEventDataSchema(declaration.external)) problems.push(`emits: "${name}"'s external must be a zod schema or true`)
      if (declaration.personal !== undefined && declaration.personal !== true) problems.push(`emits: "${name}"'s personal can only be true`)
      if (declaration.audit !== undefined && declaration.audit !== false && (typeof declaration.audit !== 'object' || (typeof (declaration.audit as { action?: unknown }).action !== 'string' && typeof (declaration.audit as { action?: unknown }).action !== 'function') || typeof (declaration.audit as { summary?: unknown }).summary !== 'function')) problems.push(`emits: "${name}"'s audit must be { action, summary } (the action a string or one made from the data, the summary a function of it), or false`)
    }
  },
  // On the consent screen, under the webhooks capability: each event it sends (the ones with an external view).
  capabilityLines: (plugin) => {
    const sent = Object.entries(plugin.emits ?? {}).filter(([, declaration]) => declaration.external).map(([name]) => `event ${name}`)
    return sent.length ? { webhooks: sent } : {}
  },
  reset: forgetModuleEvents,
  register: (plugin) => {
    for (const [name, declaration] of Object.entries(plugin.emits ?? {})) {
      registerModuleEvent({
        name: `${plugin.name}.${name}`,
        source: plugin.name,
        description: declaration.description,
        ...(declaration.data ? { data: declaration.data } : {}),
        ...(declaration.external ? { external: declaration.external } : {}),
        ...(declaration.personal ? { personal: true } : {}),
        ...(declaration.audit ? { audit: declaration.audit } : {})
      })
    }
  }
})
