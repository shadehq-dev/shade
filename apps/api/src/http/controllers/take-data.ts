import { backupDataProducer, confirmTakeData, dataProducerOf, log, startTakeData, takeDataFactors, takeDataPasskeyOptions, type DataProducer } from '@shadestack/core/services'
import { ConfirmTakeDataInput } from '@shadestack/core/schema'
import { restoreSourceFor } from '../../bootstrap/backups.ts'
import { attachmentHeaders, streamOf } from '../download.ts'
import { forwardAuthHeaders, requestMeta } from '../middleware/auth.ts'
import type { Ctx } from '../env.ts'
import { body, param } from '../input.ts'

/*
 * The one way a copy of the instance's data leaves it (decision 0003 point 10, routes/api.ts: /api/instance/data/:kind):
 * admins only (each kind's own action), after signing in again; session only. The kinds and what each needs of this
 * container: the backup reads the bucket, where backups are set up.
 */
const producersOf = (c: Ctx): DataProducer[] => [backupDataProducer(restoreSourceFor(c.var.runtime.config))]

/** The producer the path names; 404 for any other. */
const producer = (c: Ctx) => dataProducerOf(producersOf(c), param(c, 'kind'))

const identity = async (c: Ctx) => ({ auth: await c.var.runtime.auth, headers: c.req.raw.headers })

/** The admin's own second factors and whether email is set up, for the dialog. */
export const factors = async (c: Ctx) => c.json(await takeDataFactors(c.var.ctx, producer(c)))

/** A passkey challenge for signing in again, with its cookie. */
export async function passkeyOptions(c: Ctx) {
  const result = await takeDataPasskeyOptions(c.var.ctx, producer(c), await identity(c))
  forwardAuthHeaders(c, result.headers)
  return c.json(result.value)
}

/** Signing in again for one copy: a ticket for five minutes. */
export const confirm = async (c: Ctx) => c.json(await confirmTakeData(c.var.ctx, producer(c), await identity(c), await body(c, ConfirmTakeDataInput)))

/**
 * The copy itself: a form post (so the browser saves the file as it comes) with the ticket. Audited and emailed before
 * the first byte; a check that fails on the way ends the stream, which the browser shows as failed, and is reported.
 */
export async function take(c: Ctx) {
  const form = await c.req.parseBody()
  const ticket = typeof form.ticket === 'string' ? form.ticket : ''
  const chosen = producer(c)
  const started = await startTakeData(c.var.ctx, chosen, await identity(c), { ticket }, { ip: requestMeta(c).ip })
  const runtime = c.var.runtime
  async function* reported(): AsyncIterable<Uint8Array> {
    try {
      yield* started.body
    } catch (error) {
      log.error('a copy of the instance\'s data stopped', { error, kind: chosen.kind })
      void runtime.reportError({ source: 'api', scope: `data: ${chosen.kind}`, error })
      throw error
    }
  }
  return new Response(streamOf(reported()), {
    headers: { ...attachmentHeaders(started.filename), 'content-type': started.contentType, 'content-length': String(started.bytes) }
  })
}
