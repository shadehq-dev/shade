import type { CoordinationPorts } from '@shadestack/core/services'

/*
 * The Redis driver (decision 0003 point 3): builds the kernel's five ports for work in flight (leases, queue, messages,
 * counters, cache) from one Redis client, plus a second connection for subscriptions. The only place a Redis client
 * is imported (`ioredis`, added with the Redis pull request; a lint rule then keeps it out of everything else).
 *
 * Scaffold (plugin platform, Phase 3): the signature, with the client typed by a local interface; imports nothing from
 * ioredis.
 */

/** The part of a Redis client the driver uses (ioredis's `Redis` has it). */
export interface RedisClient {
  set(key: string, value: string, ...args: (string | number)[]): Promise<string | null>
  get(key: string): Promise<string | null>
  getdel(key: string): Promise<string | null>
  del(...keys: string[]): Promise<number>
  incr(key: string): Promise<number>
  pexpire(key: string, ms: number): Promise<number>
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>
  publish(channel: string, message: string): Promise<number>
  subscribe(...channels: string[]): Promise<unknown>
  unsubscribe(...channels: string[]): Promise<unknown>
  on(event: 'message', listener: (channel: string, message: string) => void): this
  on(event: 'ready' | 'reconnecting' | 'end', listener: () => void): this
  on(event: 'error', listener: (error: Error) => void): this
  quit(): Promise<string>
}

/** The ports on Redis, and how to close both connections (graceful shutdown). */
export interface RedisPorts {
  ports: CoordinationPorts
  close: () => Promise<void>
}

/** Connects to `REDIS_URL` and builds the five ports; keys prefixed `shade:<area>:`. */
export function createRedisPorts(url: string): RedisPorts {
  void url
  // TODO(Dimitri): ioredis client plus a subscriber connection; prefixes; Lua scripts; reconnect calls `onReconnect`
  // (plugin platform design §4.2, §4.5, §4.7).
  throw new Error('Not built yet: createRedisPorts')
}
