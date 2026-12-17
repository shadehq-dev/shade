import * as z from 'zod'
import {
  CapabilityDataSchema,
  derivedLinesOf,
  grewBy,
  registerCapability,
  widerCapabilityData,
  type CapabilityDefinition
} from '../../../../kernel/modules/capabilities/index.ts'
// Its bridge to the module manager (RS9g): the packages module imports no switched module, so kv registers here.
import './bridge.ts'
// Its purge schedule, registered here too since RS9g: it was loaded through the packages module's import of kv's
// front door before, and every entry that loads modules loads this file (exports/manifest-parts.ts).
import './purge.ts'
import { registerAccountData } from '../../../../features/privacy/server/index.ts'
import { forgetKvOfAccounts, KV_DEFAULT_MAX_KEYS, KV_DEFAULT_MAX_VALUE_BYTES, KV_MAX_MAX_KEYS, KV_MAX_MAX_VALUE_BYTES, kvOfAccounts } from './kv.ts'
import { own } from './data.ts'

/*
 * The `kv` capability's definition and its privacy entry (decision 0013 point 14; decision 0017; module platform design
 * §3.2, §3.6). Each provider registers the capability it gives from its own `manifest.ts`; this one is listed in
 * `exports/manifest-parts.ts`, so it is known wherever modules load. The retention purge is kv's core schedule
 * (`purge.ts`, `KV_PURGE_SCHEDULE`).
 */

/** The `kv` capability's parameters (as in `ModuleCapabilities.kv`, without `need`). */
type KvParams = z.infer<typeof KvParamsSchema>

/**
 * The `kv` capability's strict parameters: `maxKeys` (default 10 000, at most 100 000), `maxValueBytes` (default 256 KB,
 * at most 1 MB), and `data`, what it keeps (§3.6). The data rules that need the rest of the manifest (a retention kind
 * of the module's own, a personal data source named `kv`) are `dataProblems`'.
 */
const KvParamsSchema = z.strictObject({
  maxKeys: z.number().int().min(1).max(KV_MAX_MAX_KEYS).optional(),
  maxValueBytes: z.number().int().min(1).max(KV_MAX_MAX_VALUE_BYTES).optional(),
  data: CapabilityDataSchema
})

/** The `kv` capability's limits in words, for the consent (a higher quota asks again through its `wider`). */
const kvWords = (params: KvParams): string[] => [
  `at most ${params.maxKeys ?? KV_DEFAULT_MAX_KEYS} keys`,
  `values of at most ${Math.round((params.maxValueBytes ?? KV_DEFAULT_MAX_VALUE_BYTES) / 1024)} KB`
]

/**
 * How SHADE knows the `kv` capability (decision 0011 point 11): for both kinds of module, optional or required.
 * - A higher quota, or keeping more about people, asks again (`wider`).
 * - Untrusted modules keep nothing about a person in kv: they have no account routes to scope keys to an account, and no
 *   retention or personal data parts to declare it with.
 */
function kvCapability(): CapabilityDefinition<KvParams> {
  return {
    name: 'kv',
    feature: 'kv',
    sandboxName: 'kv',
    // Untrusted modules keep nothing about a person in kv.
    untrusted: params => params.data.personal !== 'none' ? ['an untrusted module keeps nothing about a person in kv (data.personal must be none)'] : [],
    params: KvParamsSchema,
    lines: plugin => derivedLinesOf(plugin, 'kv'),
    words: kvWords,
    canBeOptional: true,
    available: () => true,
    wider: (prev, next) => [
      ...grewBy('maxKeys', prev.maxKeys, next.maxKeys, KV_DEFAULT_MAX_KEYS),
      ...grewBy('maxValueBytes', prev.maxValueBytes, next.maxValueBytes, KV_DEFAULT_MAX_VALUE_BYTES),
      ...widerCapabilityData(prev.data, next.data)
    ],
    data: params => params.data
  }
}

let privacyRegistered = false

/**
 * Registers kv's privacy entry (decision 0017): the keys a module keeps for an account (`forAccount`, `personal: 'account'`) are
 * found and exported with the person, erased on their request, and deleted when their account is. Once.
 */
function registerKvPrivacy(): void {
  if (privacyRegistered) return
  privacyRegistered = true
  registerAccountData({
    key: 'plugin-kv',
    label: 'privacy.kinds.moduleKv',
    find: own((db, accountIds) => kvOfAccounts({ db }, accountIds)),
    erase: own((db, accountIds) => forgetKvOfAccounts({ db }, accountIds))
  })
}

registerCapability(kvCapability())
registerKvPrivacy()
