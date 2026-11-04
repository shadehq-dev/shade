import * as z from 'zod'
import {
  CapabilityDataSchema,
  derivedLinesOf,
  registerCapability,
  widerCapabilityData,
  type CapabilityDefinition
} from '../../../kernel/plugins/capabilities'
import { registerAccountData } from '../../privacy/server'
import { forgetKvOfUsers, KV_DEFAULT_MAX_KEYS, KV_DEFAULT_MAX_VALUE_BYTES, KV_MAX_MAX_KEYS, KV_MAX_MAX_VALUE_BYTES, kvOfUsers } from './kv'

/*
 * The `kv` capability's definition and its privacy entry (decision 0010 point 18; decision 0018; plugin platform design
 * §3.2, §3.6). Each provider registers the capability it gives from its own `manifest.ts`; this one is listed in
 * `exports/manifest-parts.ts`, so it is known wherever plugins load. The retention purge is kv's core schedule
 * (`purge.ts`, `KV_PURGE_SCHEDULE`).
 */

/** The `kv` capability's parameters (as in `PluginCapabilities.kv`, without `need`). */
export type KvParams = z.infer<typeof KvParamsSchema>

/**
 * The `kv` capability's strict parameters: `maxKeys` (default 10 000, at most 100 000), `maxValueBytes` (default 256 KB,
 * at most 1 MB), and `data`, what it keeps (§3.6). The data rules that need the rest of the manifest (a retention kind
 * of the plugin's own, a personal data source named `kv`) are `dataProblems`'.
 */
export const KvParamsSchema = z.strictObject({
  maxKeys: z.number().int().min(1).max(KV_MAX_MAX_KEYS).optional(),
  maxValueBytes: z.number().int().min(1).max(KV_MAX_MAX_VALUE_BYTES).optional(),
  data: CapabilityDataSchema
})

/** The `kv` capability's limits in words, for the consent (a higher quota asks again through its `wider`). */
const kvWords = (params: KvParams): string[] => [
  `at most ${params.maxKeys ?? KV_DEFAULT_MAX_KEYS} keys`,
  `values of at most ${Math.round((params.maxValueBytes ?? KV_DEFAULT_MAX_VALUE_BYTES) / 1024)} KB`
]

/** A number that grew, in words: `maxKeys 10000 → 20000`. */
const grew = (label: string, prev: number | undefined, next: number | undefined, fallback: number): string[] =>
  (next ?? fallback) > (prev ?? fallback) ? [`${label} ${prev ?? fallback} → ${next ?? fallback}`] : []

/**
 * How SHADE knows the `kv` capability (decision 0008 point 1): for both kinds of plugin, optional or required.
 * - A higher quota, or keeping more about people, asks again (`wider`).
 * - Untrusted plugins keep nothing about a person in kv: they have no user routes to scope keys to a user, and no
 *   retention or personal data parts to declare it with.
 */
export function kvCapability(): CapabilityDefinition<KvParams> {
  return {
    name: 'kv',
    sandboxName: 'kv',
    allowedFor: 'both',
    params: KvParamsSchema,
    lines: plugin => derivedLinesOf(plugin, 'kv'),
    words: kvWords,
    trustProblems: (params, _lines, trust) =>
      trust === 'untrusted' && params.data.personal !== 'none' ? ['an untrusted plugin keeps nothing about a person in kv (data.personal must be none)'] : [],
    canBeOptional: true,
    available: () => true,
    wider: (prev, next) => [
      ...grew('maxKeys', prev.maxKeys, next.maxKeys, KV_DEFAULT_MAX_KEYS),
      ...grew('maxValueBytes', prev.maxValueBytes, next.maxValueBytes, KV_DEFAULT_MAX_VALUE_BYTES),
      ...widerCapabilityData(prev.data, next.data)
    ],
    data: params => params.data
  }
}

let privacyRegistered = false

/**
 * Registers kv's privacy entry (decision 0018): the keys a plugin keeps for a user (`forUser`, `personal: 'user'`) are
 * found and exported with the person, erased on their request, and deleted when their account is. Once.
 */
export function registerKvPrivacy(): void {
  if (privacyRegistered) return
  privacyRegistered = true
  registerAccountData({
    key: 'plugin-kv',
    label: 'privacy.kinds.pluginKv',
    find: kvOfUsers,
    erase: forgetKvOfUsers
  })
}

registerCapability(kvCapability())
registerKvPrivacy()
