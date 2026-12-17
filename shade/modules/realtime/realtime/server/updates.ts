import { afterCommit, type ServiceContext } from '../../../../kernel/context.ts'
import { announce } from '../../../../kernel/coordination/follow.ts'
import { forbidden, validation } from '../../../../kernel/errors.ts'
import { installedModuleOf, requireCapability } from '../../../../kernel/modules/capabilities/index.ts'
import { REALTIME_TOPIC } from '../../../../kernel/modules/define.ts'
import type { ShadeChannel } from '../../../../kernel/ports.ts'

/**
 * Realtime updates (decision 0014 point 11): a module route with `realtime` names the topic of each answer, a page that keeps
 * the answer listens at the route's address (server-sent events, `apps/api/src/http/realtime.ts`), and the module says
 * when a topic changed with `sendRealtimeUpdate`. An update says only "ask again", never what changed: the page asks the
 * route again, and the route's own check decides what it sees. Updates go between containers through Redis.
 */

/** The channel of a module's topic between containers. */
export function realtimeChannel(plugin: string, topic: string): ShadeChannel {
  return `realtime:${plugin}:${topic}`
}

/**
 * Tells the pages listening to `topic` (`ModuleRoute.realtime`) that it changed, so they ask again: in the change's
 * transaction (`inTransaction`) it goes once that commits (`afterCommit`), so no page asks before and sees the old
 * answer; outside one, at once. Only from the module's own context, with the `realtime`
 * capability; a topic is 1 to 200 letters, digits and `:._-`. Fire and forget, like `announce`: Redis being away never
 * fails the change, and the pages' own repeat asks again a little later.
 */
export async function sendRealtimeUpdate(ctx: ServiceContext, topic: string): Promise<void> {
  const plugin = installedModuleOf(ctx, () => forbidden({ key: 'realtime.errors.modulesOwn' }, 'Realtime updates are a plugin\'s own: use the context SHADE gave the plugin\'s code'))
  if (!REALTIME_TOPIC.test(topic)) throw validation({ key: 'realtime.errors.topic' }, 'A realtime topic is 1 to 200 letters, digits and :._-', [{ path: 'topic', message: 'Not a realtime topic', key: 'realtime.errors.notATopic' }])
  await requireCapability(ctx, 'realtime')
  await afterCommit(ctx, () => announce(ctx, realtimeChannel(plugin, topic), 'changed'))
}
