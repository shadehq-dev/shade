/*
 * The Lua scripts of the Redis driver (decision 0003 point 3): each runs atomically on Redis.
 *
 * Scaffold (plugin platform, Phase 3): each script only raises "Not built yet", so one run by mistake fails loudly.
 * TODO(Dimitri): Lua for compare-and-delete, compare-and-extend, counter with first PEXPIRE (plugin platform design
 * §4.2, §4.5).
 */

/** Compare-and-delete: releases a lease only while this holder (and token) still holds it. */
export const RELEASE: string = 'return redis.error_reply("Not built yet: RELEASE")'

/** Compare-and-extend: renews a lease only while this holder (and token) still holds it. */
export const RENEW: string = 'return redis.error_reply("Not built yet: RENEW")'

/** A counter's hit: INCR, then PEXPIRE on the first hit of the window; returns the count and the time left. */
export const HIT: string = 'return redis.error_reply("Not built yet: HIT")'
