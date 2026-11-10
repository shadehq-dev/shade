import { afterCommit, type ServiceContext } from '../../../kernel/context.ts'
import { announce } from '../../../kernel/coordination/follow.ts'
import { forbidden, validation } from '../../../kernel/errors.ts'
import { pluginOf, requireCapability } from '../../../kernel/plugins/capabilities/index.ts'
import { LIVE_TOPIC } from '../../../kernel/plugins/define.ts'
import type { ShadeChannel } from '../../../kernel/ports.ts'

/**
 * Live updates (decision 0010 point 24): a plugin route with `live` names the topic of each answer, a page that keeps
 * the answer listens at the route's address (server-sent events, `apps/api/src/http/live.ts`), and the plugin says
 * when a topic changed with `sendLiveUpdate`. An update says only "ask again", never what changed: the page asks the
 * route again, and the route's own check decides what it sees. Updates go between containers through Redis.
 */

/** The channel of a plugin's topic between containers. */
export function liveChannel(plugin: string, topic: string): ShadeChannel {
  return `live:${plugin}:${topic}`
}

/**
 * Tells the pages listening to `topic` (`PluginRoute.live`) that it changed, so they ask again: in the change's
 * transaction (`inTransaction`) it goes once that commits (`afterCommit`), so no page asks before and sees the old
 * answer; outside one, at once. Only from the plugin's own context, with the `live`
 * capability; a topic is 1 to 200 letters, digits and `:._-`. Fire and forget, like `announce`: Redis being away never
 * fails the change, and the pages' own repeat asks again a little later.
 */
export async function sendLiveUpdate(ctx: ServiceContext, topic: string): Promise<void> {
  const plugin = pluginOf(ctx, () => forbidden({ key: 'live.errors.pluginsOwn' }, 'Live updates are a plugin\'s own: use the context SHADE gave the plugin\'s code'))
  if (!LIVE_TOPIC.test(topic)) throw validation({ key: 'live.errors.topic' }, 'A live topic is 1 to 200 letters, digits and :._-', [{ path: 'topic', message: 'Not a live topic', key: 'live.errors.notATopic' }])
  await requireCapability(ctx, 'live')
  await afterCommit(ctx, () => announce(ctx, liveChannel(plugin, topic), 'changed'))
}
