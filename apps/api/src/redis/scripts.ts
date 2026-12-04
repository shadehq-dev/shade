/*
 * The Lua scripts of the Redis driver (decision 0007 point 3; module platform design §4.2, §4.5): each runs atomically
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
 * A lease's next fencing token: one above the last, and never below Redis's clock in microseconds. The counter is in
 * Redis, which may restart and keep nothing (the deploy template's Valkey keeps no data on disk); its clock goes on, so
 * a token after a restart is still higher than every token given before it (module SDK contract: `ctx.leaseToken`
 * grows with every new holder). About 1.8 × 10^15 in 2026: a whole number well within 2^53, kept as text by `%.0f`.
 * KEYS[1] the counter. Returns the token.
 */
export const NEXT_TOKEN: string = `
local time = redis.call('TIME')
local token = math.max(tonumber(redis.call('GET', KEYS[1]) or '0') + 1, tonumber(time[1]) * 1000000 + tonumber(time[2]))
redis.call('SET', KEYS[1], string.format('%.0f', token))
return token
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
 * The queue (decision 0013 point 15, a Redis stream per queue with the consumer group `shade`). A job travels as two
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

/*
 * Circuit breakers (decision 0018 point 13.6): one per key, its state as JSON with an expiry (`s` state, `w` window start,
 * `c` calls, `f` failures, `u` open or probe time, `n` opens in this stretch, `since`, `note`). The rules and numbers are
 * the kernel's (`kernel/coordination/breakers.ts`, given as arguments); the contract suite holds both to them.
 */

/**
 * Before a call to a breaker the container saw open. KEYS[1] the breaker; ARGV[1] now, ARGV[2] the probe's time,
 * ARGV[3] how long a quiet breaker is kept after its time. Returns `{ 1, probe }` when the call may go out (probe 1 when
 * it is the probe), `{ 0, retryAt }` when it is refused.
 */
export const BREAKER_ADMIT: string = `
local raw = redis.call('GET', KEYS[1])
if not raw then return { 1, 0 } end
local b = cjson.decode(raw)
if b.s == 'closed' then return { 1, 0 } end
local now = tonumber(ARGV[1])
if b.u > now then return { 0, b.u } end
b.s = 'half-open'
b.u = now + tonumber(ARGV[2])
redis.call('SET', KEYS[1], cjson.encode(b), 'PX', math.max(1, b.u - now) + tonumber(ARGV[3]))
return { 1, 1 }
`

/**
 * After a call. KEYS[1] the breaker, KEYS[2] its owner's index (a sorted set by last use; used when ARGV[13] > 0),
 * KEYS[3] the index of breakers that are not closed (by name, for the admin's list).
 * ARGV: [1] now, [2] ok (1/0), [3] probe (1/0), [4] note, [5] a 429's wait, [6] random in [0, 1), [7] the window,
 * [8] the failures that open, [9] the first open time, [10] the longest, [11] the jitter share, [12] how long a quiet
 * breaker is kept, [13] the owner's most keys (0: no limit), [14] the breaker's name. Returns
 * `{ state, retryAt or -1, since or -1, opened }`.
 */
export const BREAKER_RECORD: string = `
local now = tonumber(ARGV[1])
local ok = ARGV[2] == '1'
local probe = ARGV[3] == '1'
local window, minFailures = tonumber(ARGV[7]), tonumber(ARGV[8])
local first, longest, jitter, keep = tonumber(ARGV[9]), tonumber(ARGV[10]), tonumber(ARGV[11]), tonumber(ARGV[12])
local limit = tonumber(ARGV[13])
if limit > 0 then
  redis.call('ZADD', KEYS[2], now, KEYS[1])
  local extra = redis.call('ZCARD', KEYS[2]) - limit
  if extra > 0 then
    for _, dropped in ipairs(redis.call('ZRANGE', KEYS[2], 0, extra - 1)) do redis.call('DEL', dropped) end
    redis.call('ZREMRANGEBYRANK', KEYS[2], 0, extra - 1)
  end
  redis.call('PEXPIRE', KEYS[2], longest + keep + window)
end
local function closed()
  return { s = 'closed', w = now, c = 0, f = 0, u = 0, n = 0, since = 0, note = '' }
end
local raw = redis.call('GET', KEYS[1])
local b = raw and cjson.decode(raw) or closed()
local opened = 0
local function open(opens)
  local power = math.min(math.max(opens, 1) - 1, 20)
  local base = math.min(first * 2 ^ power, longest)
  local time = math.floor(base + base * jitter * tonumber(ARGV[6]) + 0.5)
  local wait = math.min(tonumber(ARGV[5]), longest)
  if wait > time then time = wait end
  b.s = 'open'
  b.n = opens
  b.u = now + time
  if ARGV[4] ~= '' then b.note = ARGV[4] end
end
if b.s ~= 'closed' then
  if ok then
    b = closed()
    b.c = 1
  elseif probe then
    open(b.n + 1)
  end
else
  if now - b.w >= window then b = closed() end
  b.c = b.c + 1
  if not ok then
    b.f = b.f + 1
    if ARGV[4] ~= '' then b.note = ARGV[4] end
    if b.f >= minFailures and b.f * 2 >= b.c then
      b.since = now
      open(1)
      opened = 1
    end
  end
end
local ttl
if b.s == 'closed' then ttl = math.max(1, b.w + window - now) else ttl = math.max(1, b.u - now) + keep end
redis.call('SET', KEYS[1], cjson.encode(b), 'PX', ttl)
if b.s == 'closed' then
  redis.call('ZREM', KEYS[3], ARGV[14])
  return { 'closed', -1, -1, opened }
end
redis.call('ZADD', KEYS[3], b.since, ARGV[14])
return { b.s, b.u, b.since, opened }
`

/**
 * "Try now": an open breaker goes half-open with its probe free. KEYS[1] the breaker; ARGV[1] now, ARGV[2] how long a
 * quiet breaker is kept. Returns 1, or 0 when it is closed or gone.
 */
export const BREAKER_RESET: string = `
local raw = redis.call('GET', KEYS[1])
if not raw then return 0 end
local b = cjson.decode(raw)
if b.s == 'closed' then return 0 end
b.s = 'half-open'
b.u = tonumber(ARGV[1])
redis.call('SET', KEYS[1], cjson.encode(b), 'PX', tonumber(ARGV[2]))
return 1
`

/**
 * Sets a cache value in a group (decision 0007 point 3, a module's cache): the value with its expiry, its key in the
 * group by write time (Redis's clock), and past the group's limit the oldest written values dropped. The group lives as
 * long as its longest-lived value. KEYS[1] the value, KEYS[2] the group; ARGV[1] the value, ARGV[2] its time to live
 * in ms, ARGV[3] the group's limit.
 */
export const CACHE_SET: string = `
local ttl = tonumber(ARGV[2])
redis.call('SET', KEYS[1], ARGV[1], 'PX', ttl)
local time = redis.call('TIME')
redis.call('ZADD', KEYS[2], tonumber(time[1]) * 1000000 + tonumber(time[2]), KEYS[1])
local extra = redis.call('ZCARD', KEYS[2]) - tonumber(ARGV[3])
if extra > 0 then
  for _, dropped in ipairs(redis.call('ZRANGE', KEYS[2], 0, extra - 1)) do redis.call('DEL', dropped) end
  redis.call('ZREMRANGEBYRANK', KEYS[2], 0, extra - 1)
end
if redis.call('PTTL', KEYS[2]) < ttl then redis.call('PEXPIRE', KEYS[2], ttl) end
return 1
`
