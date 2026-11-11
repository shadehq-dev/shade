import { backupDownloadFactors, backupDownloadPasskeyOptions, confirmBackupDownload, getBackupOverview, listDownloadableBackups, log, requestBackupNow, startBackupDownload, updateBackupSettings, type BackupEnvironment } from '@shadestack/core/services'
import { ConfirmBackupDownloadInput, UpdateBackupSettingsInput } from '@shadestack/core/schema'
import { restoreSourceFor } from '../../bootstrap/backups.ts'
import { attachmentHeaders } from '../download.ts'
import { forwardAuthHeaders, requestMeta } from '../middleware/auth.ts'
import type { Config } from '../../config.ts'
import type { Ctx } from '../env.ts'
import { body, param } from '../input.ts'

/** What this container knows of the instance's backups, for the admin's card (routes/api.ts: /api/backups; decision 0035). */
const environmentOf = (config: Config): BackupEnvironment => ({
  enabled: config.backups !== null,
  rehearsalEnabled: Boolean(config.backups?.rehearsalDatabaseUrl),
  defaults: { cron: config.SHADE_BACKUP_CRON, keep: { daily: config.SHADE_BACKUP_KEEP_DAILY, weekly: config.SHADE_BACKUP_KEEP_WEEKLY, monthly: config.SHADE_BACKUP_KEEP_MONTHLY } }
})

export const show = async (c: Ctx) => c.json(await getBackupOverview(c.var.ctx, environmentOf(c.var.runtime.config)))
export const update = async (c: Ctx) => c.json(await updateBackupSettings(c.var.ctx, await body(c, UpdateBackupSettingsInput), environmentOf(c.var.runtime.config)))
/** "Back up now": asks the worker for a backup (a queued job; this container has no worker). 202: it is asked for, not done. */
export const run = async (c: Ctx) => {
  const environment = environmentOf(c.var.runtime.config)
  await requestBackupNow(c.var.ctx, environment)
  return c.json(await getBackupOverview(c.var.ctx, environment), 202)
}

/*
 * Downloading a backup (decision 0040): admins only (`backups.download`), after signing in again; the `.tar` is streamed
 * from the bucket, every part checked on the way. Without a backup target there is nothing to download (404).
 */
const identity = async (c: Ctx) => ({ auth: await c.var.runtime.auth, headers: c.req.raw.headers })

/** The bucket, where backups are set up; null otherwise (the services refuse after their permission check). */
const sourceOf = (c: Ctx) => restoreSourceFor(c.var.runtime.config)

/** The good backups still in the bucket. */
export const downloads = async (c: Ctx) => c.json(await listDownloadableBackups(c.var.ctx, sourceOf(c)))

/** The admin's own second factors, for the dialog. */
export const downloadFactors = async (c: Ctx) => c.json(await backupDownloadFactors(c.var.ctx))

/** A passkey challenge for signing in again, with its cookie. */
export async function downloadPasskeyOptions(c: Ctx) {
  const result = await backupDownloadPasskeyOptions(c.var.ctx, await identity(c))
  forwardAuthHeaders(c, result.headers)
  return c.json(result.value)
}

/** Signing in again for one backup: a ticket for five minutes. */
export const confirmDownload = async (c: Ctx) => c.json(await confirmBackupDownload(c.var.ctx, await identity(c), sourceOf(c), param(c, 'id'), await body(c, ConfirmBackupDownloadInput)))

/**
 * The download itself: a form post (so the browser saves the file as it comes) with the ticket. Audited and emailed
 * before the first byte; a part that does not match its manifest ends the stream, which the browser shows as failed.
 */
export async function download(c: Ctx) {
  const form = await c.req.parseBody()
  const ticket = typeof form.ticket === 'string' ? form.ticket : ''
  const started = await startBackupDownload(c.var.ctx, await identity(c), sourceOf(c), param(c, 'id'), { ticket }, { ip: requestMeta(c).ip })
  const runtime = c.var.runtime
  async function* reported(): AsyncIterable<Uint8Array> {
    try {
      yield* started.body
    } catch (error) {
      log.error('a backup download stopped', { error })
      void runtime.reportError({ source: 'api', scope: 'backups: download', error })
      throw error
    }
  }
  return new Response(streamOf(reported()), {
    headers: { ...attachmentHeaders(started.filename), 'content-type': 'application/x-tar', 'content-length': String(started.bytes) }
  })
}

/** A response body pulled from `chunks`; a browser that stops reading ends the iterator (its `finally` runs). */
function streamOf(chunks: AsyncIterable<Uint8Array>): ReadableStream<Uint8Array> {
  const iterator = chunks[Symbol.asyncIterator]()
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await iterator.next()
      if (next.done) controller.close()
      else controller.enqueue(next.value)
    },
    async cancel() {
      await iterator.return?.()
    }
  })
}
