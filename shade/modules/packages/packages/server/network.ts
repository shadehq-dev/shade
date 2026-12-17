import { inStep, moduleOfContext, type ServiceContext } from '../../../../kernel/context.ts'
import { forbidden, refusedModule, refusedReason } from '../../../../kernel/errors.ts'
import { networkRefusal } from '../../../../kernel/modules/capabilities/index.ts'
import { guardedFetch, hostOf, OutboundRefusal, type OutboundSeams, type OutboundVerdict } from '../../../../kernel/outbound.ts'
import { recordPermissionRefusal } from '../../../errors/errors/server/index.ts'
import { span } from '../../../../kernel/trace.ts'
import { activeCapabilityParams } from './capabilities.ts'
import { outboundLimitIn } from './outbound-limits.ts'
import { readModuleSettings } from './modules.ts'

/*
 * Outgoing requests of trusted modules (decision 0011 point 13; module platform design §4.9): `moduleFetch(ctx, url,
 * init)`, the SDK's `fetch`. The module is the one core made `ctx` for (`moduleOfContext`), and its `network`
 * capability says where it may go:
 * - https only, to a host its `hosts` name (`api.example.com`, or `*.example.com` for any name under it) on the
 *   default port, or to the origin (scheme, host and port) of one of its `fromSettings` settings' current value, read
 *   at every call, so an admin's change counts at once;
 * - every hop of a redirect is checked the same way (at most five), and every address a host resolves to must be
 *   public; the connection goes to the address that was checked (`kernel/outbound.ts`, shared with the sandbox's
 *   `/egress`);
 * - 10 seconds for the whole call, at most 5 MB of answer;
 * - at most the module's limit of calls a minute to each host (120 unless it declares or an admin sets fewer, decision 0011
 *   point 13): over it, the call is not sent and throws an `OutboundFailure` with reason `throttled` and `retryAt`.
 * A refusal is FORBIDDEN in the capability refusal's words and counted for the module (`module_refusals`), here,
 * whether the module catches it or not. A timeout, an answer over the cap, a host that is not found or a call over the
 * module's limit is an `OutboundFailure`, counted nowhere in `module_refusals`: nothing was refused by the capability.
 *
 * The operator's providers (`SHADE_PROVIDER_URLS`, `ctx.providerUrls`; decision 0013 point 3): the origin the
 * operator gave one of the module's own providers (`<module>.<provider>`, a local stand-in for tests or a proxy) may be
 * called over http and inside the network, at any hop. Only the environment sets it, never an admin, and only the
 * module it names gets it.
 *
 * One exception, for the site runner (the website module's build hook): with `allowInternal: 'rebuild'`, an
 * address from a `fromSettings` setting whose path is exactly `/rebuild` (the site runner, on the instance's own
 * network) may be internal and plain http. Only for the address asked for: a redirect from it is not followed.
 *
 * This bounds what core grants a trusted module, not what its code can do (decision 0011 point 1, 0011 point 19): a
 * trusted module runs in the API's process and could call Node's `fetch` or `node:https` itself. `moduleFetch` is the
 * documented, required way; the approval checks show code that goes past it, and nothing stops code that sets out to.
 */

/** `fetch`'s options, and the site runner's exception. */
export type ModuleFetchInit = RequestInit & {
  /** `'rebuild'`: an address from a `fromSettings` setting with the path `/rebuild` may be internal (the site runner). */
  allowInternal?: 'rebuild'
}

/** The `network` capability's parameters, as declared and agreed to. */
interface NetworkParams {
  hosts?: readonly string[]
  fromSettings?: readonly string[]
}

let seams: OutboundSeams = {}

/**
 * Stand-ins for the network in tests (`@shadestack/module-sdk/testing`'s `stubModuleNetwork`): a resolver, where a
 * checked address really connects, or the connection itself. Gives the function that puts the real network back.
 */
export function stubModuleNetwork(stand: OutboundSeams | null): () => void {
  const before = seams
  seams = stand ?? {}
  return () => {
    seams = before
  }
}

/** The stand-ins in force (the connections use the same ones). */
export const networkSeams = (): OutboundSeams => seams

/** Whether `host` is one the capability names: the same name, or a name under a `*.` wildcard's domain. */
export function isDeclaredHost(host: string, hosts: readonly string[]): boolean {
  const name = host.toLowerCase()
  return hosts.some(entry => entry === name || (entry.startsWith('*.') && name.endsWith(entry.slice(1)) && name.length > entry.length - 1))
}

/** The origins of the `fromSettings` settings' current values (http and https addresses only). */
async function settingOrigins(ctx: ServiceContext, plugin: string, names: readonly string[]): Promise<string[]> {
  if (!names.length) return []
  const settings = await readModuleSettings(ctx, plugin)
  const origins: string[] = []
  for (const name of names) {
    const value = settings[name]
    if (typeof value !== 'string' || !value.trim()) continue
    try {
      const url = new URL(value.trim())
      if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) origins.push(url.origin)
    } catch {
      // A setting that is no address names no host.
    }
  }
  return origins
}

/**
 * The address the operator gave the calling module's provider `name` (`SHADE_PROVIDER_URLS`'s `<module>.<provider>`;
 * decision 0013 point 3), or undefined to use the provider's own: `providerUrl(ctx, 'mollie') ?? MOLLIE_API`. Never
 * another module's.
 */
export function providerUrl(ctx: ServiceContext, name: string): string | undefined {
  const plugin = moduleOfContext(ctx)
  if (!plugin) return undefined
  const key = `${plugin}.${name}`
  return ctx.providerUrls && Object.hasOwn(ctx.providerUrls, key) ? ctx.providerUrls[key] : undefined
}

/** The origins of the operator's addresses for the module's own providers (`<module>.<provider>`). */
function providerOrigins(ctx: ServiceContext, plugin: string): string[] {
  return Object.entries(ctx.providerUrls ?? {}).flatMap(([key, value]) => {
    if (!key.startsWith(`${plugin}.`)) return []
    try {
      return [new URL(value).origin]
    } catch {
      return []
    }
  })
}

/** The `network` rules for one hop (exported for tests). */
export function networkVerdict(url: URL, hop: number, rules: { hosts: readonly string[], origins: readonly string[], providers?: readonly string[], allowInternal?: 'rebuild' | undefined }): OutboundVerdict {
  // The operator's address for one of the module's own providers: http and internal too (a local stand-in).
  if (rules.providers?.includes(url.origin)) return { allow: true, internal: true }
  const fromSetting = rules.origins.includes(url.origin)
  if (hop === 0 && rules.allowInternal === 'rebuild' && fromSetting && url.pathname === '/rebuild') return { allow: true, internal: true }
  if (url.protocol !== 'https:') return { allow: false, reason: 'scheme' }
  if (fromSetting) return { allow: true }
  if (!isDeclaredHost(url.hostname, rules.hosts)) return { allow: false, reason: 'host' }
  if (url.port !== '') return { allow: false, reason: 'port' }
  return { allow: true }
}

/**
 * `fetch` for the module core made `ctx` for, refusing (FORBIDDEN, counted) what its `network` capability doesn't
 * allow. The answer's body is read in full before it is returned (at most 5 MB). Redirects are followed by default,
 * each checked; `redirect: 'manual'` returns a redirect as the answer.
 */
export async function moduleFetch(ctx: ServiceContext, url: string | URL, init: ModuleFetchInit = {}): Promise<Response> {
  const plugin = moduleOfContext(ctx)
  if (!plugin) throw forbidden({ key: 'packages.errors.fetchNeedsContext' }, 'moduleFetch calls out for a plugin: give it the context SHADE gave the plugin')
  // The capability and the limits are read together, once (decision 0019 point 8.3), in the request's step or a step of this call.
  const once = inStep(ctx)
  let params: NetworkParams
  try {
    params = (await activeCapabilityParams(once, 'network') ?? {}) as NetworkParams
  } catch (error) {
    // Counted here, so a refusal the module catches still counts; the copy thrown is not counted again.
    if (refusedModule(error) !== plugin) throw error
    await recordPermissionRefusal(ctx, { kind: 'package', plugin, action: 'capability.network', reason: refusedReason(error), via: ctx.via })
    throw forbidden((error as Error).message)
  }
  const { allowInternal, redirect, ...request } = init
  const rules = { hosts: params.hosts ?? [], origins: await settingOrigins(ctx, plugin, params.fromSettings ?? []), providers: providerOrigins(ctx, plugin), allowInternal }
  const callsPerMinute = await outboundLimitIn(once, plugin)
  try {
    // A span of the module's call (decision 0018 point 11.3); the outbound call inside it is a span of its own, host only.
    return await span('ctx.fetch', { plugin, host: hostOf(url) }, () => guardedFetch(url, request, { check: (target, hop) => networkVerdict(target, hop, rules) }, { ...seams, owner: `package:${plugin}`, callsPerMinute, redirect: redirect ?? 'follow' }))
  } catch (error) {
    if (!(error instanceof OutboundRefusal)) throw error
    await recordPermissionRefusal(ctx, { kind: 'package', plugin, action: 'capability.network', reason: error.reason, via: ctx.via })
    throw forbidden(networkRefusal(plugin, error.target, error.reason))
  }
}
