/*
 * The plugins' cache's front door (decision 0003): values trusted plugins can rebuild, in Redis behind the cache port
 * (decision 0007 point 3), cleared by core's content events. Its capability registers from `manifest.ts`.
 */
export { clearContentTags, clearEveryPluginCache, entryTags, pluginCache, settleContentClears, type CacheOptions, type CacheTag, type CacheValue, type ContentTag, type PluginCache } from './cache.ts'
