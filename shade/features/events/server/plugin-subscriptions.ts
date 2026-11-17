import * as z from 'zod'
import { asPlugin, type ServiceContext } from '../../../kernel/context.ts'
import { refusedAction } from '../../../kernel/errors.ts'
import { linesWith, registerCapability, requireCapability } from '../../../kernel/plugins/capabilities/index.ts'
import type { ShadePlugin } from '../../../kernel/plugins/define.ts'
import { onUntrustedPlugins } from '../../../kernel/plugins/loader.ts'
import { registerManifestPart } from '../../../kernel/plugins/manifest-parts.ts'
import { isPluginOn } from '../../../kernel/plugins/switch.ts'
import { QueueHandBack } from '../../../kernel/queue/consumer.ts'
import type { EventPayloads, ShadeEvent } from '../shared/events.ts'
import { EVENT_NAME, eventDeclaration } from './catalog.ts'
import { forgetPluginSubscriptions, subscribe, type PluginSubscriber } from './subscriptions.ts'

/*
 * Plugins' subscriptions (decision 0051 point 5): a plugin hears core's and other plugins' events in the manifest part
 * `on`, with the capability `subscribe` (its consent lines are the events it hears); an untrusted plugin's `on` (its
 * sandbox package's list) calls its sandbox.
 * - **durable** (the default): a job of the plugin's own queue, `plugin:<plugin>:on:<event>`, run on the worker as the
 *   plugin's own actor (`asPlugin`, its `uses`; never the rights of whoever caused the event), retried, recorded, and
 *   waiting while the plugin is off. Its handler gets the full view.
 * - **immediate**: right after the commit, at most once, as the plugin, without a database; it names its repair. Never
 *   waited for: a plugin's handler never holds up the answer to the change.
 * A plugin never hears its own events, and has at most `PLUGIN_SUBSCRIPTION_MAX` subscriptions.
 */

/*
 * The handlers are written as methods (`{ listener(…) }['listener']`), whose parameters TypeScript compares both ways:
 * so a handler typed for one event's data still fits `on`'s catch-all for any event, and an event's data is given to
 * its handler without a cast.
 */

/** A plugin's handler of an event whose data is `D`: as the plugin; throws to be tried again (durable). */
export type PluginEventListener<D = unknown> = { listener(ctx: ServiceContext, event: ShadeEvent<D>): Promise<void> }['listener']

/** A plugin's immediate handler of an event whose data is `D`: as the plugin, without a database. */
type PluginImmediateListener<D> = { listener(ctx: Omit<ServiceContext, 'db'>, event: ShadeEvent<D>): void | Promise<void> }['listener']

/**
 * One entry of `on`: the handler, or the handler with how it is delivered. Written as an object, it names its
 * `delivery` for its handler's event to be typed: TypeScript can't tell `{ handler }` alone from an immediate one.
 */
export type PluginSubscription<D = unknown>
  = | PluginEventListener<D>
    | { handler: PluginEventListener<D>, delivery?: 'durable' }
    | { handler: PluginImmediateListener<D>, delivery: 'immediate', repair: string }

/**
 * The manifest part `on`: by event name, its subscription, whose event's data is typed for each event in
 * `EventPayloads` (`'paths.addresses.moved'`: `{ moves, live }`), and `unknown` for any other.
 */
export type PluginEventHandlers
  = & { [E in keyof EventPayloads]?: PluginSubscription<EventPayloads[E]> }
    & { [event: string]: PluginSubscription | undefined }

declare module '../../../kernel/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * The events it hears (decision 0051 point 5): `{ 'entries.entry.published': (ctx, event) => … }`, core's or other
     * plugins', each delivered durably as the plugin's own actor (or `{ handler, delivery: 'immediate', repair }`).
     * Trusted plugins only, with the `subscribe` capability; each event a line of its consent.
     */
    on?: PluginEventHandlers
  }
}

/** The most subscriptions one plugin has (decision 0051 point 8). */
export const PLUGIN_SUBSCRIPTION_MAX = 50

/** How long a delivery to a plugin switched off after it was sent waits before it is looked at again. */
const PLUGIN_OFF_WAIT_MS = 60_000

/** One subscription of a plugin: the event, a durable or immediate handler, and its repair. */
interface Wanted {
  event: string
  delivery: 'durable' | 'immediate'
  repair?: string
  handle: (ctx: ServiceContext, event: ShadeEvent) => unknown
}

/** What a plugin hears: its `on`. */
function wantedOf(plugin: ShadePlugin): Wanted[] {
  return Object.entries(plugin.on ?? {}).flatMap(([event, entry]): Wanted[] => (entry ? [wantedOne(event, entry)] : []))
}

/** One entry of `on` as a subscription. */
function wantedOne(event: string, entry: PluginSubscription): Wanted {
  if (typeof entry === 'function') return { event, delivery: 'durable', handle: entry }
  if (entry.delivery === 'immediate') return { event, delivery: 'immediate', repair: entry.repair, handle: entry.handler as Wanted['handle'] }
  return { event, delivery: 'durable', handle: entry.handler }
}

/**
 * Whether the plugin may hear now: false only for the capability's own refusal (an optional `subscribe` an admin left
 * off, or a consent still to be given), and the delivery is done. Any other failure of the check (the database, a
 * missing check) is thrown, so the delivery is tried again and recorded on its outbox row, never taken for "hears
 * nothing".
 */
async function hearsNow(ctx: ServiceContext): Promise<boolean> {
  try {
    await requireCapability(ctx, 'subscribe')
    return true
  } catch (error) {
    if (refusedAction(error) === 'capability.subscribe') return false
    throw error
  }
}

/** Subscribes each of `plugin`'s wanted events, as the plugin, under its own key (`plugin:<plugin>:on:<event>`). */
function subscribePlugin(plugin: ShadePlugin, from: PluginSubscriber['from']): void {
  const name = plugin.name
  const subscriber = { name, from }
  for (const wanted of wantedOf(plugin)) {
    const key = `plugin:${name}:on:${wanted.event}`
    if (wanted.delivery === 'immediate') {
      subscribe(wanted.event, key, (ctx, event) => {
        if (!isPluginOn(name)) return
        // Not waited for, and at most once: a failure is logged, and its repair puts it right.
        void Promise.resolve()
          .then(() => wanted.handle(asPlugin(ctx as ServiceContext, name), event))
          .catch((error: unknown) => ctx.log.warn('a plugin\'s immediate subscriber failed', { plugin: name, event: event.name, error }))
      }, { delivery: 'immediate', repair: wanted.repair!, plugin: subscriber })
      continue
    }
    // An untrusted plugin's `on` hears the ids view: who, what and when, never the data (decision 0051).
    const view = from === 'untrusted' ? { view: 'ids' as const } : {}
    subscribe(wanted.event, key, async (ctx, event) => {
      // Switched off after it was sent: back to wait, its try not counted (the relay sends no more meanwhile).
      if (!isPluginOn(name)) throw new QueueHandBack(PLUGIN_OFF_WAIT_MS, `The ${name} plugin is off`)
      const own = asPlugin(ctx, name)
      if (!await hearsNow(own)) return
      await wanted.handle(own, event)
    }, { plugin: subscriber, ...view })
  }
}

// The subscribe capability (decision 0010 point 27; `events` until 16 November 2026, decision 0051): what a plugin hears
// of core's and other plugins' changes; a new event asks again.
registerCapability<Record<string, never>>({
  name: 'subscribe',
  // Untrusted plugins too (decision 0051, Dimitri, 16 November 2026): their sandbox package's `on` list, each event in
  // its ids view, durably; never an event heard immediately only.
  untrusted: (_params, lines) => lines.flatMap((line) => {
    const event = line.startsWith('hears ') ? line.slice('hears '.length) : null
    if (!event) return [`${line}: an untrusted plugin only hears events`]
    return eventDeclaration(event)?.immediateOnly ? [`${event} is heard immediately only, which an untrusted plugin can't`] : []
  }),
  params: z.strictObject({}),
  lines: linesWith('subscribe'),
  canBeOptional: true,
  available: () => true
})

registerManifestPart({
  key: 'on',
  // Each key a catalog event's full name, never the plugin's own; each value a function or { handler, delivery }. With
  // the subscribe capability: an untrusted plugin's (its sandbox package's `on` list) each a durable function, judged by
  // the capability's `untrusted`.
  validate: (plugin: ShadePlugin, problems: string[]) => {
    const on = (plugin as { on?: unknown }).on
    if (on !== undefined) {
      if (!on || typeof on !== 'object' || Array.isArray(on)) {
        problems.push('on must be { \'<source>.<thing>.<verb>\': (ctx, event) => … }')
        return
      }
      for (const [event, entry] of Object.entries(on)) {
        if (!EVENT_NAME.test(event)) problems.push(`on: "${event}" is not an event's full name, <source>.<thing>.<verb>`)
        else if (event.startsWith(`${plugin.name}.`)) problems.push(`on: "${event}" is the plugin's own event; a plugin hears only core's and other plugins'`)
        const value = entry as { handler?: unknown, delivery?: unknown, repair?: unknown } | null
        if (eventDeclaration(event)?.immediateOnly && (typeof entry === 'function' || value?.delivery !== 'immediate')) problems.push(`on: "${event}" is heard immediately only: { handler, delivery: 'immediate', repair }`)
        if (typeof entry === 'function') continue
        if (!value || typeof value !== 'object' || typeof value.handler !== 'function') {
          problems.push(`on: "${event}" must be a function (ctx, event) => …, or { handler, delivery }`)
          continue
        }
        if (value.delivery !== undefined && value.delivery !== 'durable' && value.delivery !== 'immediate') problems.push(`on: "${event}"'s delivery is durable or immediate`)
        if (value.delivery === 'immediate' && (typeof value.repair !== 'string' || !value.repair.trim())) problems.push(`on: "${event}" is immediate, so it names its repair: what puts it right when it is lost`)
        const extra = Object.keys(value).filter(key => !['handler', 'delivery', 'repair'].includes(key))
        if (extra.length) problems.push(`on: "${event}" has keys SHADE does not know: ${extra.join(', ')}`)
      }
      if (Object.keys(on).length && !plugin.capabilities?.subscribe) problems.push('hearing events needs the subscribe capability: capabilities: { subscribe: {} }')
    }
    const heard = Object.keys(plugin.on ?? {}).length
    if (heard > PLUGIN_SUBSCRIPTION_MAX) problems.push(`a plugin hears at most ${PLUGIN_SUBSCRIPTION_MAX} events; this one hears ${heard}`)
  },
  reset: () => forgetPluginSubscriptions('catalog'),
  register: (plugin: ShadePlugin) => subscribePlugin(plugin, 'catalog'),
  // On the consent screen, under the subscribe capability: each event it hears.
  capabilityLines: plugin => (plugin.on && Object.keys(plugin.on).length ? { subscribe: Object.keys(plugin.on).map(event => `hears ${event}`) } : {})
})

// The untrusted plugins' `on` (their sandbox package's list) are subscriptions as theirs too, each time they are set.
onUntrustedPlugins((plugins) => {
  forgetPluginSubscriptions('untrusted')
  for (const plugin of plugins) subscribePlugin(plugin, 'untrusted')
})
