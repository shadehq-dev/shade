import { auditDataProducer, backupDataProducer, confirmTakeData, dataProducerOf, instanceDataProducer, log, startTakeData, takeDataFactors, takeDataPasskeyOptions, takeDataResult, type DataProducer } from '@shadestack/core/services'
import { ConfirmTakeDataInput, TakeDataInput } from '@shadestack/core/schema'
import { restoreSourceFor } from '../../bootstrap/backups.ts'
import { attachmentHeaders, streamOf } from '../download.ts'
import { forwardAuthHeaders, requestMeta } from '../middleware/auth.ts'
import type { Ctx } from '../env.ts'
import { body, param } from '../input.ts'

/*
 * The one way a copy of the instance's data leaves it (decision 0003 point 10, routes/api.ts: /api/instance/data/:kind):
 * admins only (each kind's own action), after signing in again; session only. The kinds and what each needs of this
 * container: the backup reads the bucket, where backups are set up; the instance export (decision 0003 point 11) and the
 * audit log export (decision 0019 point 12) need nothing of it.
 */
const producersOf = (c: Ctx): DataProducer[] => [backupDataProducer(restoreSourceFor(c.var.runtime.config)), instanceDataProducer, auditDataProducer]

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

/** What the copy started with a ticket holds (its name and size, and the audit export's count and SHA-256), for the dialog while the browser saves it. */
export const result = async (c: Ctx) => c.json(await takeDataResult(c.var.ctx, producer(c), await identity(c), await body(c, TakeDataInput)))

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
  // What the kind adds, as audited (the audit export's `sha256` and `entries`), for a client that reads the headers.
  const added = Object.fromEntries(Object.entries(started.result).flatMap(([key, value]) => typeof value === 'string' || typeof value === 'number' ? [[`x-shade-${key}`, String(value)]] : []))
  return new Response(streamOf(reported()), {
    headers: { ...attachmentHeaders(started.filename), ...added, 'content-type': started.contentType, 'content-length': String(started.bytes) }
  })
}
