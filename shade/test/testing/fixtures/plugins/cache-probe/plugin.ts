import { definePlugin, pluginCache, type ServiceContext } from '@shadestack/plugin-sdk/server'

/**
 * A fixture of core's tests (decision 0002 point 2, decision 0007 point 3): the cache as a booking plugin uses it. The
 * week's free times are worked out once and kept under the plugin's own tag, which a change of the opening hours
 * clears in every container. No instance ever has it.
 */
export default definePlugin({
  name: 'cache-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a plugin with a cache.',
  capabilities: { cache: {} }
})

/** The week's free times, read through the cache: `workOut` runs on a miss only. */
export function freeTimes(ctx: ServiceContext, week: string, workOut: () => Promise<string[]>): Promise<string[]> {
  return pluginCache(ctx).wrap(`free:${week}`, workOut, { ttlMs: 60 * 60_000, tags: ['opening-hours'] })
}

/** What the plugin does once the opening hours changed: every week's free times are worked out again. */
export async function openingHoursChanged(ctx: ServiceContext): Promise<void> {
  await pluginCache(ctx).clearTag('opening-hours')
}
