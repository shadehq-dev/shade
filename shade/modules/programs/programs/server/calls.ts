import { moduleOfContext, type ServiceContext } from '../../../../kernel/context.ts'
import { parseInput, permissionRefused, serviceUnavailable, validation } from '../../../../kernel/errors.ts'
import { requireCapability } from '../../../../kernel/modules/capabilities/index.ts'
import { PROGRAM_CALL_MAX_BODY_BYTES, ProgramRequest, type ProgramsParams } from '../shared/programs.ts'
import { approvedProgram, hostOf, hostRefusal } from './host.ts'
import { db } from './data.ts'

/*
 * SHADE calling one of the client's programs (decision 0006 point 2.5; programs host plan step H5): through the host,
 * never by a plain address (`moduleFetch` refuses private ones). For trusted modules (`callProgram` in the module SDK)
 * and core alike:
 * - a module calls only the programs its `programs` capability names (`capabilities: { programs: { names: ['…'] } }`,
 *   decision 0011); any other is refused (FORBIDDEN, counted for the module like every capability refusal);
 * - core's own code (no module's context) calls any approved program: it is SHADE itself, after its own checks;
 * - only an approved program, only on this instance's host (CONFLICT without one), only a path on it, with a short list
 *   of headers, at most 1 MB of body, 10 seconds by default and 60 at most; the host forwards it to the program's
 *   declared port on its own network and logs it in the program's log (method, path without query, status, time).
 * The answer is a `Response`: the program's status, its headers from the host's short list, and its body (at most 5 MB).
 */

/** Statuses whose answer has no body (`Response` refuses one). */
const NO_BODY = new Set([204, 205, 304])

/**
 * Calls an approved program through the host and answers what it said. Refuses (FORBIDDEN) a module whose `programs`
 * capability doesn't name it; NOT_FOUND for no such program; CONFLICT when it is not approved, there is no host or it
 * isn't running there; VALIDATION for a request the rules refuse; UNAVAILABLE when the host or the program cannot be
 * reached, fails or is too slow.
 */
export async function callProgram(ctx: ServiceContext, name: string, request: ProgramRequest): Promise<Response> {
  const plugin = moduleOfContext(ctx)
  if (plugin) {
    const params = await requireCapability(ctx, 'programs') as ProgramsParams | null
    if (!params?.names.includes(name)) {
      throw permissionRefused('capability.programs', `The ${plugin} plugin does not have the programs capability for ${name}`, { plugin, reason: 'not declared' })
    }
  }
  const call = parseInput(ProgramRequest, request)
  const body = typeof call.body === 'string' ? new TextEncoder().encode(call.body) : call.body
  if (body && body.byteLength > PROGRAM_CALL_MAX_BODY_BYTES) throw validation({ key: 'programs.errors.bodyTooLarge' }, 'A call\'s body is at most 1 MB')
  await approvedProgram(db(ctx), name)
  const host = hostOf(ctx)
  let answer
  try {
    answer = await host.call(name, { method: call.method, path: call.path, headers: call.headers, timeoutMs: call.timeoutMs, ...(call.port !== undefined ? { port: call.port } : {}), ...(body ? { body } : {}) })
  } catch (error) {
    throw hostRefusal(error, name)
  }
  if (answer.status < 200 || answer.status > 599) throw serviceUnavailable({ key: 'programs.errors.programFailed', params: { name, message: `status ${answer.status}` } }, `${name} answered with status ${answer.status}`)
  return new Response(NO_BODY.has(answer.status) || call.method === 'HEAD' ? null : answer.body as Uint8Array<ArrayBuffer>, { status: answer.status, headers: answer.headers })
}
