import { pluginOfContext, type ServiceContext } from '../../../kernel/context.ts'
import { parseInput, permissionRefused, serviceUnavailable, validation } from '../../../kernel/errors.ts'
import { requireCapability } from '../../../kernel/plugins/capabilities/index.ts'
import { SERVICE_CALL_MAX_BODY_BYTES, ServiceRequest, type ServicesParams } from '../shared/services.ts'
import { approvedService, hostOf, hostRefusal } from './host.ts'

/*
 * SHADE calling one of the client's services (decision 0002 point 14.5; shade-services plan step H5): through the host,
 * never by a plain address (`pluginFetch` refuses private ones). For trusted plugins (`callService` in the plugin SDK)
 * and core alike:
 * - a plugin calls only the services its `services` capability names (`capabilities: { services: { names: ['…'] } }`,
 *   decision 0008); any other is refused (FORBIDDEN, counted for the plugin like every capability refusal);
 * - core's own code (no plugin's context) calls any approved service: it is SHADE itself, after its own checks;
 * - only an approved service, only on this instance's host (CONFLICT without one), only a path on it, with a short list
 *   of headers, at most 1 MB of body, 10 seconds by default and 60 at most; the host forwards it to the service's
 *   declared port on its own network and logs it in the service's log (method, path without query, status, time).
 * The answer is a `Response`: the service's status, its headers from the host's short list, and its body (at most 5 MB).
 */

/** Statuses whose answer has no body (`Response` refuses one). */
const NO_BODY = new Set([204, 205, 304])

/**
 * Calls an approved service through the host and answers what it said. Refuses (FORBIDDEN) a plugin whose `services`
 * capability doesn't name it; NOT_FOUND for no such service; CONFLICT when it is not approved, there is no host or it
 * isn't running there; VALIDATION for a request the rules refuse; UNAVAILABLE when the host or the service cannot be
 * reached, fails or is too slow.
 */
export async function callService(ctx: ServiceContext, name: string, request: ServiceRequest): Promise<Response> {
  const plugin = pluginOfContext(ctx)
  if (plugin) {
    const params = await requireCapability(ctx, 'services') as ServicesParams | null
    if (!params?.names.includes(name)) {
      throw permissionRefused('capability.services', `The ${plugin} plugin does not have the services capability for ${name}`, plugin)
    }
  }
  const call = parseInput(ServiceRequest, request)
  const body = typeof call.body === 'string' ? new TextEncoder().encode(call.body) : call.body
  if (body && body.byteLength > SERVICE_CALL_MAX_BODY_BYTES) throw validation({ key: 'services.errors.bodyTooLarge' }, 'A call\'s body is at most 1 MB')
  await approvedService(ctx.db, name)
  const host = hostOf(ctx)
  let answer
  try {
    answer = await host.call(name, { method: call.method, path: call.path, headers: call.headers, timeoutMs: call.timeoutMs, ...(call.port !== undefined ? { port: call.port } : {}), ...(body ? { body } : {}) })
  } catch (error) {
    throw hostRefusal(error, name)
  }
  if (answer.status < 200 || answer.status > 599) throw serviceUnavailable({ key: 'services.errors.serviceFailed', params: { name, message: `status ${answer.status}` } }, `${name} answered with status ${answer.status}`)
  return new Response(NO_BODY.has(answer.status) || call.method === 'HEAD' ? null : answer.body as Uint8Array<ArrayBuffer>, { status: answer.status, headers: answer.headers })
}
