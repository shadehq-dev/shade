import * as z from 'zod'
import { asPlugin, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { linesWith, registerCapability, requireCapability } from '../../../kernel/plugins/capabilities/index.ts'
import type { ShadePlugin } from '../../../kernel/plugins/define.ts'
import { registerManifestPart } from '../../../kernel/plugins/manifest-parts.ts'
import { isPluginOn } from '../../../kernel/plugins/switch.ts'
import { recordError } from '../../errors/server/index.ts'
import { defineQueue, enqueue } from '../../queue/server/index.ts'

/*
 * Events between plugins (decision 0010 point 27): a plugin's declared webhook events are its events for other plugins too. A
 * trusted plugin listens with the manifest part `on` (`{ 'commerce.order.paid': (ctx, event) => … }`) and the `events`
 * capability, whose lines are what it hears. A sent event becomes one job per listener on the queue, written with the
 * change (`sendWebhookEvent`) and run after the commit on the worker, as the listener's own actor, retried with
 * backoff; one past its tries is in the error log as `plugin:<listener>`, scope `events`, which its health card counts.
 * A listener is always optional: while the sender is off or not installed it hears nothing.
 */

/** What a listener gets: the event's full name, the plugin that sent it, the sender's data and when it happened. */
export interface PluginEvent<T = unknown> {
  /** `<sender>.<event>`, such as `commerce.order.paid`. */
  name: string
  /** The plugin that sent it. */
  plugin: string
  data: T
  /** When it was sent, ISO 8601. */
  at: string
}

/** A listener: runs as the listening plugin's own actor; throws to be tried again. */
export type PluginEventListener = (ctx: ServiceContext, event: PluginEvent) => Promise<void>

declare module '../../../kernel/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * What it does when another plugin sends one of its declared webhook events (decision 0010 point 27): `{ '<sender>.<event>':
     * (ctx, event) => … }`, run on the worker after the sender's change commits, as this plugin's own actor, retried
     * with backoff. Trusted plugins only, with the `subscribe` capability (`capabilities: { subscribe: {} }`); each event a
     * line of its consent.
     */
    on?: Record<string, PluginEventListener>
  }
}

/** An event's full name: `<plugin>.<event>`, both short names with dots allowed in the event. */
const EVENT_NAME = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9_.-]*$/

/** The listeners by event: the plugin and its function. */
const listeners = new Map<string, { plugin: string, listen: PluginEventListener }[]>()

/** The plugins listening to `event` (`<sender>.<event>`), never the sender itself. */
export function listenersOf(event: string, sender: string): string[] {
  return (listeners.get(event) ?? []).map(entry => entry.plugin).filter(plugin => plugin !== sender)
}

/** How many tries a listener gets after the first, and the first wait (doubling to an hour). */
export const EVENT_RETRIES = 5
export const EVENT_BACKOFF_MS = 60_000

/**
 * The events' queue: one job per listener and event, as the system on the worker; the listener runs as itself. A
 * listener that is off, lost the capability or is gone hears nothing (the job is done).
 */
export const eventQueue = defineQueue<{ listener: string, event: PluginEvent }>({
  name: 'events.deliver',
  feature: 'webhooks',
  concurrency: 4,
  retries: EVENT_RETRIES,
  backoffMs: EVENT_BACKOFF_MS,
  timeoutMs: 30_000,
  handle: async (ctx, { listener, event }) => {
    const entry = listeners.get(event.name)?.find(candidate => candidate.plugin === listener)
    if (!entry || !isPluginOn(listener)) return
    const own = asPlugin(ctx, listener)
    if (!await requireCapability(own, 'subscribe').then(() => true, () => false)) return
    await entry.listen(own, event)
  },
  giveUp: async (ctx, { listener, event }, error) => {
    await recordError(ctx, { source: `plugin:${listener}`, plugin: listener, scope: 'events', error: new Error(`The ${listener} plugin could not handle ${event.name}: ${error instanceof Error ? error.message : String(error)}`) }).catch(() => null)
  }
})

/** Writes one job per listener of `event` from `sender`, with the change (`tx`). How many listeners. */
export async function queueEvent(tx: DbOrTx, sender: string, event: string, data: unknown): Promise<number> {
  const heard = listenersOf(event, sender)
  const at = new Date().toISOString()
  for (const listener of heard) await enqueue(tx, eventQueue, { listener, event: { name: event, plugin: sender, data, at } })
  return heard.length
}

// The subscribe capability (decision 0010 point 27; `events` until 16 November 2026, decision 0051): what a plugin hears
// of other plugins' changes; a new event asks again.
registerCapability<Record<string, never>>({
  name: 'subscribe',
  feature: 'webhooks',
  untrusted: false,
  params: z.strictObject({}),
  lines: linesWith('subscribe'),
  canBeOptional: true,
  available: () => true
})

registerManifestPart({
  key: 'on',
  // Each key a full event name of another plugin, each value a function, with the subscribe capability, trusted
  // plugins' only: an untrusted plugin that listens is refused (decision 0010 point 27: trusted plugins first).
  validate: (plugin: ShadePlugin, problems: string[]) => {
    const on = (plugin as { on?: unknown }).on
    if (on === undefined) return
    if (!on || typeof on !== 'object' || Array.isArray(on)) {
      problems.push('on must be { \'<plugin>.<event>\': (ctx, event) => … }')
      return
    }
    for (const [event, listen] of Object.entries(on)) {
      if (!EVENT_NAME.test(event)) problems.push(`on: "${event}" is not an event's full name, <plugin>.<event>`)
      else if (event.startsWith(`${plugin.name}.`)) problems.push(`on: "${event}" is the plugin's own event; a plugin hears only other plugins'`)
      if (typeof listen !== 'function') problems.push(`on: "${event}" must be a function (ctx, event) => …`)
    }
    if (Object.keys(on).length && !plugin.capabilities?.subscribe) problems.push('listening to other plugins\' events needs the subscribe capability: capabilities: { subscribe: {} }')
  },
  reset: () => listeners.clear(),
  register: (plugin: ShadePlugin) => {
    for (const [event, listen] of Object.entries(plugin.on ?? {})) listeners.set(event, [...listeners.get(event) ?? [], { plugin: plugin.name, listen }])
  },
  // On the consent screen, under the subscribe capability: each event it hears.
  capabilityLines: plugin => (plugin.on && Object.keys(plugin.on).length ? { subscribe: Object.keys(plugin.on).map(event => `hears ${event}`) } : {})
})
