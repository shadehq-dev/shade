/*
 * The Lua scripts of the Redis driver (decision 0003 point 3; plugin platform design §4.2, §4.5): each runs atomically
 * on Redis, so no other client's command lands between its steps.
 */

/**
 * Compare-and-delete: releases a lease only while this holder (and token) still holds it.
 * KEYS[1] the lease; ARGV[1] `<holder>:<token>`. Returns 1 when released, 0 when another holds it (or nobody).
 */
export const RELEASE: string = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`

/**
 * Compare-and-extend: renews a lease only while this holder (and token) still holds it.
 * KEYS[1] the lease; ARGV[1] `<holder>:<token>`, ARGV[2] the new time to live in ms. Returns 1 when renewed, else 0.
 */
export const RENEW: string = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], ARGV[2])
end
return 0
`

/**
 * A counter's hit in a fixed window: INCR, then PEXPIRE on the first hit of the window (or on a counter that somehow
 * lost its expiry, so none lives forever). KEYS[1] the counter; ARGV[1] the window in ms. Returns `{ count, ms left }`.
 */
export const HIT: string = `
local count = redis.call('INCR', KEYS[1])
local left = redis.call('PTTL', KEYS[1])
if count == 1 or left < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  left = tonumber(ARGV[1])
end
return { count, left }
`

/*
 * The queue (decision 0010 point 19, a Redis stream per queue with the consumer group `shade`). A job travels as two
 * fields: `dedupe` (its dedupe key, or empty) and `job` (its JSON). A delayed job waits in a sorted set by due time,
 * as `<dedupe>\n<job JSON>`; the claimed hash maps a job's id to `<stream entry id>\n<dedupe>`.
 */

/**
 * Moves the delayed jobs that are due onto the stream. KEYS[1] the stream, KEYS[2] the delayed set; ARGV[1] now (ms),
 * ARGV[2] at most this many. Returns how many moved.
 */
export const PROMOTE: string = `
local due = redis.call('ZRANGEBYSCORE', KEYS[2], '-inf', ARGV[1], 'LIMIT', 0, tonumber(ARGV[2]))
for _, member in ipairs(due) do
  local cut = string.find(member, '\\n', 1, true)
  redis.call('XADD', KEYS[1], '*', 'dedupe', string.sub(member, 1, cut - 1), 'job', string.sub(member, cut + 1))
  redis.call('ZREM', KEYS[2], member)
end
return #due
`

/**
 * Takes a claimed job off the stream: acked, or (with ARGV[3] and ARGV[4]) back in the delayed set as a retry.
 * KEYS[1] the stream, KEYS[2] the claimed hash, KEYS[3] the delayed set; ARGV[1] the job's id, ARGV[2] the group,
 * ARGV[3] the retry's due time (ms) and ARGV[4] the retried job's JSON, both empty for an ack.
 * Returns the job's dedupe key (empty when it had none), or false when the job is not claimed.
 */
export const SETTLE: string = `
local claimed = redis.call('HGET', KEYS[2], ARGV[1])
if not claimed then
  return false
end
local cut = string.find(claimed, '\\n', 1, true)
local entry = string.sub(claimed, 1, cut - 1)
local dedupe = string.sub(claimed, cut + 1)
redis.call('XACK', KEYS[1], ARGV[2], entry)
redis.call('XDEL', KEYS[1], entry)
redis.call('HDEL', KEYS[2], ARGV[1])
if ARGV[4] ~= '' then
  redis.call('ZADD', KEYS[3], tonumber(ARGV[3]), dedupe .. '\\n' .. ARGV[4])
end
return dedupe
`
