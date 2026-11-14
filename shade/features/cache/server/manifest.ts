import * as z from 'zod'
import { grewBy, linesWith, registerCapability } from '../../../kernel/plugins/capabilities/index.ts'
import { CACHE_DEFAULT_MAX_KEYS, CACHE_DEFAULT_MAX_VALUE_BYTES, CACHE_MAX_MAX_KEYS, CACHE_MAX_MAX_VALUE_BYTES } from './cache.ts'

/*
 * The `cache` capability (decision 0003 point 3; decision 0008 point 1): the plugins' cache registers the capability it
 * gives. Listed in `exports/manifest-parts.ts`, so it is known wherever plugins load.
 */

/**
 * The `cache` capability's strict parameters: `maxKeys` (default 1000, at most 10 000) and `maxValueBytes` (default
 * 64 KB, at most 1 MB). It keeps no records (Redis holds nothing that can't be rebuilt), so it declares no `data`.
 */
export const CacheParamsSchema = z.strictObject({
  maxKeys: z.number().int().min(1).max(CACHE_MAX_MAX_KEYS).optional(),
  maxValueBytes: z.number().int().min(1).max(CACHE_MAX_MAX_VALUE_BYTES).optional()
})
export type CacheParams = z.infer<typeof CacheParamsSchema>

/**
 * How SHADE knows the `cache` capability: trusted plugins only, optional or required; a higher quota asks again.
 * Untrusted plugins keep using kv with `ttlMs` (the bridge has no cache yet).
 */
registerCapability<CacheParams>({
  name: 'cache',
  allowedFor: 'trusted',
  params: CacheParamsSchema,
  lines: linesWith('cache'),
  words: params => [
    `at most ${params.maxKeys ?? CACHE_DEFAULT_MAX_KEYS} values`,
    `values of at most ${Math.round((params.maxValueBytes ?? CACHE_DEFAULT_MAX_VALUE_BYTES) / 1024)} KB`
  ],
  canBeOptional: true,
  available: () => true,
  wider: (prev, next) => [
    ...grewBy('maxKeys', prev.maxKeys, next.maxKeys, CACHE_DEFAULT_MAX_KEYS),
    ...grewBy('maxValueBytes', prev.maxValueBytes, next.maxValueBytes, CACHE_DEFAULT_MAX_VALUE_BYTES)
  ]
})
