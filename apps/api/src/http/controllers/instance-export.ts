import { confirmInstanceExport, instanceExportFactors, instanceExportPasskeyOptions, log, startInstanceExport } from '@shadestack/core/services'
import { ConfirmInstanceExportInput } from '@shadestack/core/schema'
import { attachmentHeaders, streamOf } from '../download.ts'
import { forwardAuthHeaders, requestMeta } from '../middleware/auth.ts'
import type { Ctx } from '../env.ts'
import { body } from '../input.ts'

/*
 * Exporting an instance (decision 0003 point 11, routes/api.ts: /api/instance/export): admins only (`instance.export`), after
 * signing in again; session only. The `.tar` is streamed from one snapshot, every file checked against the first pass.
 */
const identity = async (c: Ctx) => ({ auth: await c.var.runtime.auth, headers: c.req.raw.headers })

/** The admin's own second factors, for the dialog. */
export const factors = async (c: Ctx) => c.json(await instanceExportFactors(c.var.ctx))

/** A passkey challenge for signing in again, with its cookie. */
export async function passkeyOptions(c: Ctx) {
  const result = await instanceExportPasskeyOptions(c.var.ctx, await identity(c))
  forwardAuthHeaders(c, result.headers)
  return c.json(result.value)
}

/** Signing in again for one export: a ticket for five minutes. */
export const confirm = async (c: Ctx) => c.json(await confirmInstanceExport(c.var.ctx, await identity(c), await body(c, ConfirmInstanceExportInput)))

/**
 * The export itself: a form post (so the browser saves the file as it comes) with the ticket. Audited and emailed
 * before the first byte; a file that differs from what was measured ends the stream, which the browser shows as failed.
 */
export async function download(c: Ctx) {
  const form = await c.req.parseBody()
  const ticket = typeof form.ticket === 'string' ? form.ticket : ''
  const started = await startInstanceExport(c.var.ctx, await identity(c), { ticket }, { ip: requestMeta(c).ip })
  const runtime = c.var.runtime
  async function* reported(): AsyncIterable<Uint8Array> {
    try {
      yield* started.body
    } catch (error) {
      log.error('an instance export stopped', { error })
      void runtime.reportError({ source: 'api', scope: 'instance: export', error })
      throw error
    }
  }
  return new Response(streamOf(reported()), {
    headers: { ...attachmentHeaders(started.filename), 'content-type': 'application/x-tar', 'content-length': String(started.bytes) }
  })
}
