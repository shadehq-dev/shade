// Vitest's global setup of the db project's Redis tests (vitest.config.ts): the test Redis is up before they start
// (the Redis driver's tests; decision 0007).
import { ensureTestRedis } from './test-redis.mjs'

export default function setup(): void {
  ensureTestRedis()
}
