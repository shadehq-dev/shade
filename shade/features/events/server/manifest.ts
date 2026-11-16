import type { ShadePlugin } from '../../../kernel/plugins/define.ts'
import { registerManifestPart } from '../../../kernel/plugins/manifest-parts.ts'
import { forgetPluginEvents, isEventDataSchema, registerPluginEvent, type EventDataSchema } from './catalog.ts'
// The manifest part `on`, the subscribe capability and the hooks as aliases: plugins' subscriptions (decision 0051 point 5).
import './plugin-subscriptions.ts'

/*
 * The manifest part `emits` (decision 0051 points 2 and 9): the events a plugin publishes, each declared once, with
 * what it means, its data's shape and its external view. Other plugins hear them in `on`, webhooks send their external
 * view. The `webhooks` capability's event map (`capabilities.webhooks.events`, what an event means) is read as `emits`
 * too until 0.1.0: each of its events is declared with its data, as is, for its external view.
 */

/** One of a plugin's events, under its name in `emits` (`order.paid`, emitted as `<plugin>.order.paid`). */
export interface PluginEventDeclaration {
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
}

declare module '../../../kernel/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * The events it publishes (decision 0051): `{ 'order.paid': { description, data?, external?, personal? } }`, each
     * emitted with `emit(ctx, 'order.paid', subject, data)` in the transaction of its change, as `<plugin>.order.paid`.
     * Trusted plugins only.
     */
    emits?: Record<string, PluginEventDeclaration>
  }
}

/** An event's name in its plugin: lowercase words joined by dots, at least a thing and a verb (`order.paid`). */
const EMITTED_NAME = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/
const DECLARATION_KEYS = ['description', 'data', 'external', 'personal']

/** The webhooks capability's events (`{ 'order.paid': 'what it means' }`), read as `emits` until 0.1.0. */
function webhookEventsOf(plugin: ShadePlugin): Record<string, string> {
  const events = (plugin.capabilities?.webhooks as { events?: unknown } | undefined)?.events
  return events && typeof events === 'object' && !Array.isArray(events) ? events as Record<string, string> : {}
}

/** A plugin's declared events by their name in it: `emits`, then the webhooks capability's events. */
function declaredEvents(plugin: ShadePlugin): [string, PluginEventDeclaration][] {
  const emitted = Object.entries(plugin.emits ?? {})
  const aliased = Object.entries(webhookEventsOf(plugin))
    .filter(([name]) => !Object.hasOwn(plugin.emits ?? {}, name))
    .map(([name, description]): [string, PluginEventDeclaration] => [name, { description, external: true }])
  return [...emitted, ...aliased]
}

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
      if (Object.hasOwn(webhookEventsOf(plugin), name)) problems.push(`emits: "${name}" is declared in capabilities.webhooks.events too: keep it in emits alone`)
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
    }
  },
  reset: forgetPluginEvents,
  register: (plugin) => {
    for (const [name, declaration] of declaredEvents(plugin)) {
      registerPluginEvent({
        name: `${plugin.name}.${name}`,
        source: plugin.name,
        description: declaration.description,
        ...(declaration.data ? { data: declaration.data } : {}),
        ...(declaration.external ? { external: declaration.external } : {}),
        ...(declaration.personal ? { personal: true } : {})
      })
    }
  }
})
