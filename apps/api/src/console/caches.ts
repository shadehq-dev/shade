/**
 * After a restore or an import has replaced the content, every module's cached values are cleared
 * (`clearEveryModuleCache`): they were read from what was there before, and none of it may come back.
 */
import { clearEveryModuleCache } from '@shadestack/core/services'
import { createRedisPorts } from '../redis/driver.ts'

/** Clears every module's cached values in the Redis at `redisUrl`, for `command`. False when Redis does not answer. */
export async function clearModuleCaches(redisUrl: string, command: string): Promise<boolean> {
  const redis = createRedisPorts(redisUrl, { name: `shade-${command}` })
  try {
    await redis.ping(5000)
    await clearEveryModuleCache(redis.ports.cache)
    return true
  } catch {
    return false
  } finally {
    await redis.close().catch(() => {})
  }
}

/** What the command says once the values were cleared. */
export const CACHES_CLEARED = 'The plugins\' cached values were cleared: nothing read from the old data is kept.'

/** What the command says when Redis could not be reached. */
export const cachesNotCleared = (command: string): string =>
  `Redis could not be reached, so the plugins' cached values were not cleared: until they expire (a day at most) they may show what was there before the ${command}. Empty Redis (it holds only work in flight) before starting the containers.`
