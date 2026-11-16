import { announce } from '../../../kernel/coordination/follow.ts'
import { REALTIME_TOPIC, type ShadePlugin } from '../../../kernel/plugins/define.ts'
import { isPluginOn } from '../../../kernel/plugins/switch.ts'
import { forgetPluginSubscriptions, subscribe, type ShadeEvent } from '../../events/server/index.ts'
import { realtimeChannel } from './updates.ts'

/*
 * Events as realtime updates (decision 0051 point 6): a plugin maps events to the topics of its routes in its `realtime`
 * part (`events: { 'commerce.order.paid': event => `order:${event.subject.id}` }`), and each such event tells the pages
 * that keep those topics to ask again. An immediate subscription, right after the commit: an update says only "ask
 * again", so a lost one is put right by the pages' own repeat. The direct `sendRealtimeUpdate` stays for what is no
 * event.
 */

/** The topics an event changes for a plugin's pages: one, several, or none. */
export type RealtimeEventTopics = (event: ShadeEvent) => string | readonly string[] | null | undefined

/** The plugin's `realtime.events`, or none. */
export const eventTopicsOf = (plugin: ShadePlugin): Record<string, RealtimeEventTopics> =>
  ((plugin.realtime as { events?: Record<string, RealtimeEventTopics> } | undefined)?.events ?? {})

/** Subscribes each of a plugin's mapped events, immediately, as an update of its topics. */
export function subscribeEventTopics(plugin: ShadePlugin): void {
  for (const [name, topicsOf] of Object.entries(eventTopicsOf(plugin))) {
    subscribe(name, `plugin:${plugin.name}:realtime:${name}`, (ctx, event) => {
      if (!isPluginOn(plugin.name)) return
      const topics = topicsOf(event)
      for (const topic of typeof topics === 'string' ? [topics] : topics ?? []) {
        if (REALTIME_TOPIC.test(topic)) announce(ctx, realtimeChannel(plugin.name, topic), 'changed')
      }
    }, { delivery: 'immediate', feature: 'realtime', repair: 'the pages ask again at their own repeat', plugin: { name: plugin.name, from: 'realtime' } })
  }
}

/** Forgets the plugins' mapped events (the catalog loading again). */
export const forgetEventTopics = (): void => forgetPluginSubscriptions('realtime')
