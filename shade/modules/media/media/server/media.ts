import { rebuildPortQuiet, requiredFilesPort } from '../../../../kernel/service-ports.ts'
import { registerCoreSchedule } from '../../../../kernel/schedules/registry.ts'
import { randomUUID } from 'node:crypto'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { ALLOWED_IMAGE_MIME, CropMediaInput, MAX_SVG_BYTES, SVG_MIME, type SvgRefusal, IMAGE_VARIANT_WIDTHS, maxUploadBytes, MediaListQuery, mimeAccepted, UpdateMediaInput, type Media, type MediaUsage, type MediaVariant, type VariantFormat } from '../shared/media.ts'
import type { Paginated } from '../../../../kernel/common.ts'
import { and, asc, count, desc, eq, ilike, inArray, isNull, like, or, sql, type SQL } from 'drizzle-orm'
import * as z from 'zod'
import { inTransaction, withDb, type ServiceContext } from '../../../../kernel/context.ts'
import { defineEvent, emitEvent } from '../../../../kernel/events/index.ts'
import { conflict, forbidden, INVALID_INPUT, notFound, parseInput, validation } from '../../../../kernel/errors.ts'
import { createVariants, cropImage, isAnimated, readImageInfo, stripMetadata, type ImageInfo } from './images.ts'
import { checkSvg, looksLikeXml, type SvgCheck } from './svg.ts'
import { sniffPlayable } from './sniff.ts'
import { assertCan, can } from '../../../../kernel/permissions.ts'
import type { FilesDriver } from './files/index.ts'
import { likePattern, normalizeUuid, pageOf, toIso } from '../../../../kernel/service-helpers.ts'
import { SYSTEM_ACTOR_ID } from '../../../audit/audit/server/index.ts'
import { readLanguages } from '../../../settings/settings/server/index.ts'
import { media as mediaTable, mediaLocales, mediaOrphans } from './media.sql.ts'
import { mediaFilesDeleted } from './deleted-files.ts'
import { deleteOrRemember, findRow, unusedMediaOf, usageOf, type MediaRow } from './rows.ts'
import { assertRoom, assertTeamRoom } from '../../../../modules/operations/limits/server/index.ts'
import { bumpCounter, USAGE_OWNER } from '../../../../kernel/counters/index.ts'
// What media count toward the storage limit (decision 0004 point 15).
import './limit-counts.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/** A file received by the upload route. Everything here is client-supplied and untrusted. */
export interface UploadedFile {
  filename: string
  /** Content-Type the client claimed. Informational only — the real type is sniffed from `data`. */
  claimedMime?: string
  data: Uint8Array
}

/** Routes pass the query already parsed (`missingAlt` a boolean); MCP and tests may pass the raw string. */
/** The library's orders: newest (default) or oldest first, name A–Z or Z–A, largest or smallest first. */
const MEDIA_SORTS: Record<string, SQL[]> = {
  '-createdAt': [desc(mediaTable.createdAt)],
  'createdAt': [asc(mediaTable.createdAt)],
  'filename': [asc(sql`lower(${mediaTable.filename})`)],
  '-filename': [desc(sql`lower(${mediaTable.filename})`)],
  '-size': [desc(mediaTable.size)],
  'size': [asc(mediaTable.size)]
}

const ParsedMediaListQuery = MediaListQuery.extend({ missingAlt: z.union([z.boolean(), z.stringbool()]).optional() })

/** File extension per stored format (never taken from the client's filename). */
const EXTENSION: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif'
}
const VARIANT_EXTENSION: Record<VariantFormat, string> = { avif: 'avif', webp: 'webp', jpeg: 'jpg', png: 'png' }

type Translations = Media['translations']

declare module '../../../../kernel/events/shared' {
  interface EventPayloads {
    /** Its name and type, and the media item as it is when heard (null once deleted). */
    'media.file.uploaded': { filename: string, mime: string, media: Media | null }
    /** What changed about an existing media item: its alt text or name (`updated`), its file (`replaced`), or its place in the trash (`trashed`, `restored`). */
    'media.file.changed': { filename: string, change: 'updated' | 'replaced' | 'trashed' | 'restored', summary?: string }
  }
}

// A file was uploaded to the media library (decision 0014): its name and type; the full view reads the item.
defineEvent({
  name: 'media.file.uploaded',
  source: 'media',
  description: 'A file was uploaded to the media library',
  data: z.strictObject({ filename: z.string(), mime: z.string() }),
  full: async (ctx, event) => {
    const [row] = await db(ctx).select().from(mediaTable).where(eq(mediaTable.id, event.subject.id))
    return { ...(event.data as object), media: row ? toMedia(requiredFilesPort(ctx), row) : null }
  },
  external: z.object({ filename: z.string(), mime: z.string() }),
  // Audited by the bus when emitted (decision 0019 point 9, RS4c): the upload's own entry.
  audit: {
    action: 'media.upload',
    summary: data => `Uploaded "${(data as { filename: string }).filename}"`
  }
})

// An existing media item changed (decision 0014): what changed, and its name then. The modules' cache hears it and
// clears its `media` tag (decision 0007 point 3); no external view.
defineEvent({
  name: 'media.file.changed',
  source: 'media',
  description: 'A media library item changed: its alt text or name, its file, or its place in the trash',
  data: z.strictObject({
    filename: z.string(),
    change: z.enum(['updated', 'replaced', 'trashed', 'restored']),
    /** An edit's or a new file's own line (`Updated alt of "x"`), when the event's data alone does not make it. */
    summary: z.string().optional()
  }),
  // Audited by the bus when emitted (decision 0019 point 9, RS4c): one entry per change, the action by its kind.
  audit: {
    action: (data) => {
      const { change } = data as { change: string }
      return change === 'trashed' ? 'media.trash' : change === 'restored' ? 'media.untrash' : 'media.update'
    },
    summary: (data) => {
      const { filename, change, summary } = data as { filename: string, change: string, summary?: string }
      if (summary) return summary
      return change === 'trashed' ? `Moved "${filename}" to the trash` : `Restored "${filename}" from the trash`
    }
  }
})

function toMedia(storage: FilesDriver, row: MediaRow, translations: Translations = {}): Media {
  return {
    id: row.id,
    filename: row.filename,
    storageKey: row.storageKey,
    mime: row.mime,
    size: row.size,
    width: row.width,
    height: row.height,
    alt: row.alt,
    translations,
    focal: row.focal ?? null,
    url: storage.url(row.storageKey),
    variants: row.variants.map(variant => ({ ...variant, url: storage.url(variant.storageKey) })),
    createdBy: row.createdBy,
    createdAt: toIso(row.createdAt)
  }
}

/** Alt text in other languages of `ids`, by media id. */
async function loadTranslations(db: DbOrTx, ids: string[]): Promise<Map<string, Translations>> {
  const out = new Map<string, Translations>()
  if (!ids.length) return out
  const rows = await db.select().from(mediaLocales).where(inArray(mediaLocales.parentId, ids))
  for (const row of rows) out.set(row.parentId, { ...out.get(row.parentId), [row.locale]: { alt: row.alt } })
  return out
}

async function withTranslations(db: DbOrTx, storage: FilesDriver, rows: MediaRow[]): Promise<Media[]> {
  const translations = await loadTranslations(db, rows.map(row => row.id))
  return rows.map(row => toMedia(storage, row, translations.get(row.id)))
}

/** Display name: no folders, no control characters, at most 200 characters, never empty. */
function sanitizeFilename(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? ''
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200)
  return clean || 'image'
}

/**
 * Lists media, newest first.
 * - Permission: `media.read`.
 * - `search` matches filename and alt (ILIKE). `mime`: exact, or `image/*` → `LIKE 'image/%'`.
 * - `missingAlt` → images without alt text in the default language or in any other site language (decision 0008:
 *   on the site a missing translation falls back to the default alt, so this is where editors find them). Paginate.
 * - Map rows to `Media` adding `url`/variant urls via `requiredFilesPort(ctx).url(key)`.
 */
export async function listMedia(ctx: ServiceContext, query: z.input<typeof ParsedMediaListQuery>): Promise<Paginated<Media>> {
  assertCan(ctx.actor, 'media.read')
  const parsed = parseInput(ParsedMediaListQuery, query)
  const conditions: (SQL | undefined)[] = [isNull(mediaTable.deletedAt)]
  if (parsed.search) {
    const pattern = likePattern(parsed.search)
    conditions.push(or(ilike(mediaTable.filename, pattern), ilike(mediaTable.alt, pattern)))
  }
  if (parsed.mime) {
    conditions.push(parsed.mime.endsWith('/*')
      ? like(mediaTable.mime, `${parsed.mime.slice(0, -2)}/%`)
      : eq(mediaTable.mime, parsed.mime))
  }
  // Only images need alt text; documents are linked by their name.
  if (parsed.missingAlt) {
    const others = (await readLanguages(ctx)).others
    const untranslated = others.length
      ? sql`exists (select 1 from unnest(array[${sql.join(others.map(language => sql`${language.code}`), sql`, `)}]::text[]) as wanted(locale)
          where not exists (select 1 from ${mediaLocales} where ${mediaLocales.parentId} = ${mediaTable.id}
            and ${mediaLocales.locale} = wanted.locale and ${mediaLocales.alt} <> ''))`
      : undefined
    conditions.push(like(mediaTable.mime, 'image/%'), untranslated ? or(eq(mediaTable.alt, ''), untranslated) : eq(mediaTable.alt, ''))
  }
  const where = and(...conditions)
  const { limit, offset } = pageOf(parsed)
  const order = MEDIA_SORTS[parsed.sort ?? '-createdAt']
  if (!order) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'sort', message: `Sort by one of: ${Object.keys(MEDIA_SORTS).join(', ')}` }])
  const [rows, [total]] = await Promise.all([
    db(ctx).select().from(mediaTable).where(where).orderBy(...order, desc(mediaTable.id)).limit(limit).offset(offset),
    db(ctx).select({ value: count() }).from(mediaTable).where(where)
  ])
  const storage = requiredFilesPort(ctx)
  return { items: await withTranslations(db(ctx), storage, rows), total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/** The most files `findMediaTypes` reads at once; more ids are left out. */
const MAX_TYPES = 500

/**
 * The type (`image/jpeg`, `application/pdf`) of each media library file of these ids, under the id as it was given; an
 * id that isn't a file is left out, and so is any after the first MAX_TYPES. Read with `db` alone, for a check that
 * holds for whoever saves (a json field's check: which file types each place takes); every caller checks first.
 */
export async function findMediaTypes(ctx: DataContext, ids: readonly string[]): Promise<Map<string, string>> {
  const given = new Map<string, string[]>()
  for (const id of ids.slice(0, MAX_TYPES)) {
    const key = normalizeUuid(id)
    if (key) given.set(key, [...(given.get(key) ?? []), id])
  }
  const found = new Map<string, string>()
  if (!given.size) return found
  const rows = await db(ctx).select({ id: mediaTable.id, mime: mediaTable.mime }).from(mediaTable).where(and(inArray(mediaTable.id, [...given.keys()]), isNull(mediaTable.deletedAt)))
  for (const row of rows) {
    for (const id of given.get(row.id) ?? []) found.set(id, row.mime)
  }
  return found
}

/** One media item. Permission: `media.read`. NOT_FOUND. */
export async function getMedia(ctx: ServiceContext, id: string): Promise<Media> {
  assertCan(ctx.actor, 'media.read')
  const [media] = await withTranslations(db(ctx), requiredFilesPort(ctx), [await findRow(db(ctx), id)])
  return media!
}

/** A PDF by its content: it starts with `%PDF-` (within the first bytes, as readers allow). */
function isPdf(data: Uint8Array): boolean {
  const head = new TextDecoder('latin1').decode(data.subarray(0, 1024))
  return head.includes('%PDF-')
}

/** A WOFF2 web font by its content: the file starts with the signature `wOF2`. */
function isWoff2(data: Uint8Array): boolean {
  return data.byteLength > 48 && data[0] === 0x77 && data[1] === 0x4F && data[2] === 0x46 && data[3] === 0x32
}

/** The kinds stored as they are (no variants): their type and file extension. */
const FILE_KINDS = {
  'application/pdf': 'pdf',
  'font/woff2': 'woff2',
  'image/svg+xml': 'svg',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'audio/mpeg': 'mp3',
  'text/vtt': 'vtt'
} as const

const UPLOAD_TYPES = 'JPEG, PNG, WebP, AVIF, GIF, SVG, PDF, WOFF2, MP4, WebM, MP3, WebVTT'

/** The refusal of a file over its type's limit (`maxUploadBytes`). */
function tooLarge(filename: string, max: number) {
  return validation({ key: 'media.errors.tooLarge', params: { file: filename, mb: max / 1024 / 1024 } }, `"${filename}" is larger than ${max / 1024 / 1024} MB`)
}

/**
 * What a file is, for replacing one: a new file must be of the old one's kind, so every place that takes only images,
 * documents, fonts, videos, audio or captions keeps fitting. Each with the refusal's admin text `media.errors.<key>`.
 */
const REPLACE_KINDS = [
  { kind: 'document', accept: ['application/pdf'], key: 'replacePdf', text: 'Replace a PDF with a PDF' },
  { kind: 'font', accept: ['font/woff2'], key: 'replaceFont', text: 'Replace a font with a WOFF2 font' },
  { kind: 'video', accept: ['video/*'], key: 'replaceVideo', text: 'Replace a video with an MP4 or WebM video' },
  { kind: 'audio', accept: ['audio/*'], key: 'replaceAudio', text: 'Replace audio with an MP3 file' },
  { kind: 'captions', accept: ['text/vtt'], key: 'replaceCaptions', text: 'Replace captions with a WebVTT file' },
  { kind: 'image', accept: ['image/*'], key: 'replaceImage', text: 'Replace an image with an image' }
] as const

const replaceKindOf = (mime: string) => REPLACE_KINDS.find(entry => mimeAccepted(mime, entry.accept))!

/** Why an SVG was refused, in the API's own message (the admin shows `media.errors.svg.<reason>`). */
const SVG_REFUSAL_TEXT: Record<SvgRefusal, string> = {
  tooLarge: `an SVG may be at most ${MAX_SVG_BYTES / 1024 / 1024} MB`,
  encoding: 'an SVG must be UTF-8 text',
  malformed: 'it is not a well-formed SVG file',
  doctype: 'an SVG may not have a DOCTYPE or ENTITY declaration',
  instruction: 'an SVG may not have processing instructions',
  script: 'an SVG may not contain scripts',
  event: 'an SVG may not have event attributes (on…)',
  foreignObject: 'an SVG may not contain foreignObject',
  embedded: 'an SVG may not embed other documents',
  external: 'an SVG may not load anything from outside the file',
  scriptUrl: 'an SVG may not contain javascript: or data: addresses (only PNG, JPEG or WebP pictures in an image)',
  animation: 'an SVG may not animate links, events or attributes off the list',
  element: 'this element is not allowed in an SVG',
  attribute: 'this attribute is not allowed in an SVG',
  namespace: 'an SVG may only use the SVG and XLink namespaces',
  style: 'this CSS is not allowed in an SVG',
  notSvg: 'the file is not an SVG image',
  size: 'an SVG needs a width and height or a viewBox'
}

/** The refusal of an SVG that failed the check (`checkSvg`), with its reason's admin text. */
function svgRefused(filename: string, check: Extract<SvgCheck, { ok: false }>) {
  const params = { file: filename, name: check.name, line: check.line, mb: MAX_SVG_BYTES / 1024 / 1024 }
  const what = check.name ? ` (${check.name})` : ''
  return validation({ key: `media.errors.svg.${check.reason}`, params }, `"${filename}" is refused: ${SVG_REFUSAL_TEXT[check.reason]}${what}, line ${check.line}`)
}

/** An SVG that passed the check: its size. Throws the refusal otherwise. */
function checkedSvg(filename: string, data: Uint8Array): { width: number, height: number } {
  const check = checkSvg(data)
  if (!check.ok) throw svgRefused(filename, check)
  return { width: check.width, height: check.height }
}

/**
 * Stores an uploaded document (a PDF), web font (WOFF2), SVG image (checked first), video (MP4, WebM), audio (MP3) or
 * captions (WebVTT): as it is, recognised by its content (`sniff.ts` for video, audio and captions, whose metadata is
 * kept); no variants (documents are linked, fonts used by the theme, SVGs drawn by the browser at any size, video and
 * audio played as they are), and dimensions and alt text for SVGs only. Same storage keys, audit and hook as images.
 */
async function uploadDocument(ctx: ServiceContext & { actor: NonNullable<ServiceContext['actor']> }, file: UploadedFile, filename: string, mime: keyof typeof FILE_KINDS = 'application/pdf', size = { width: 0, height: 0 }, kept?: KeptMedia): Promise<Media> {
  const createdBy = ctx.actor.id === SYSTEM_ACTOR_ID ? null : ctx.actor.id
  const id = kept?.id ?? randomUUID()
  const now = kept?.createdAt ?? new Date()
  const storageKey = `media/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${id}.${FILE_KINDS[mime]}`
  await requiredFilesPort(ctx).put(storageKey, file.data, { contentType: mime })
  let row: MediaRow
  try {
    row = await inTransaction(ctx, async (inTx) => {
      const tx = db(inTx)
      // The instance's limits (decision 0004 point 15): its storage, and the database for what the team adds.
      await assertRoom(withDb(ctx, tx), 'storage', file.data.byteLength)
      await assertTeamRoom(withDb(ctx, tx), ctx.actor)
      const [inserted] = await tx.insert(mediaTable).values({
        id, filename, storageKey, mime, size: file.data.byteLength, width: size.width, height: size.height, alt: '', focal: null, variants: [], createdBy, createdAt: now
      }).returning()
      // The storage counter (RS5h): the file's bytes, in the write's transaction.
      await bumpCounter(tx, USAGE_OWNER, 'storage', file.data.byteLength)
      // Audited by the `media.file.uploaded` event's audit line: `media.upload`.
      await emitEvent(withDb(ctx, tx), 'media.file.uploaded', { type: 'media', id }, { filename, mime })
      return inserted!
    })
  } catch (error) {
    await deleteOrRemember(ctx, [storageKey])
    throw error
  }
  const media = toMedia(requiredFilesPort(ctx), row)
  return media
}

/**
 * Stores an uploaded image (or a file kept as it is, see `uploadDocument`).
 * - Permission: `media.upload`.
 * - Validate: `data.byteLength` ≤ `maxUploadBytes` of its type (VALIDATION), `readImageInfo(data)` not null and its
 *   sniffed mime in ALLOWED_IMAGE_MIME (VALIDATION "Unsupported file type") — never trust `claimedMime`
 *   or the extension.
 * - Sanitise `filename` for display (strip paths and control characters, max 200 chars).
 * - `stripMetadata` (removes EXIF incl. GPS) before storing anything.
 * - Storage key: `media/<yyyy>/<mm>/<id>.<ext>` where id is a new uuid and ext comes from the sniffed mime
 *   (never from the client filename). Variants: `media/<yyyy>/<mm>/<id>-<width>.<format>`.
 * - Store the original, then `createVariants(data, info, IMAGE_VARIANT_WIDTHS)` — no upscaling — and store each.
 * - Insert the row with `alt: ''`, `focal: null`, variants, createdBy = actor.
 * - If the insert fails, delete the stored objects (best effort) before rethrowing.
 * - Audit `media.upload`, with the event `media.file.uploaded`.
 */
export async function uploadMedia(ctx: ServiceContext, file: UploadedFile): Promise<Media> {
  return storeUpload(ctx, file)
}

/** An imported item's own id and time (`importMedia`); an upload gets new ones. */
interface KeptMedia {
  id: string
  createdAt: Date
}

/** `uploadMedia`, keeping an imported item's id and time when given. */
async function storeUpload(ctx: ServiceContext, file: UploadedFile, kept?: KeptMedia): Promise<Media> {
  assertCan(ctx.actor, 'media.upload')
  const createdBy = ctx.actor.id === SYSTEM_ACTOR_ID ? null : ctx.actor.id
  const filename = sanitizeFilename(file.filename)
  // Video, audio and captions by their signature first: a video may be larger than every other kind.
  const playable = sniffPlayable(file.data)
  const max = maxUploadBytes(playable ?? '')
  if (file.data.byteLength > max) throw tooLarge(filename, max)
  if (playable) return uploadDocument(ctx as never, file, filename, playable, undefined, kept)
  // An SVG (any XML) never reaches the image library: it is checked, then kept as it is.
  if (looksLikeXml(file.data)) return uploadDocument(ctx as never, file, filename, SVG_MIME, checkedSvg(filename, file.data), kept)
  const sniffed = await readImageInfo(file.data)
  if (!sniffed && isPdf(file.data)) return uploadDocument(ctx as never, file, filename, undefined, undefined, kept)
  if (!sniffed && isWoff2(file.data)) return uploadDocument(ctx as never, file, filename, 'font/woff2', undefined, kept)
  if (!sniffed || !(ALLOWED_IMAGE_MIME as readonly string[]).includes(sniffed.mime)) {
    throw validation({ key: 'media.errors.unsupportedType', params: { file: filename, types: UPLOAD_TYPES } }, `Unsupported file type for "${filename}": use ${UPLOAD_TYPES}`)
  }

  const data = await stripMetadata(file.data, sniffed.mime)
  // Orientation is baked in now, so the stored file's own dimensions are the displayed ones.
  const info = (await readImageInfo(data)) ?? sniffed
  const generated = await createVariants(data, info, IMAGE_VARIANT_WIDTHS)

  const id = kept?.id ?? randomUUID()
  const now = kept?.createdAt ?? new Date()
  const folder = `media/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`
  const storageKey = `${folder}/${id}.${EXTENSION[info.mime]}`
  const variants: MediaVariant[] = generated.map(variant => ({
    width: variant.width,
    height: variant.height,
    format: variant.format,
    storageKey: `${folder}/${id}-${variant.width}.${VARIANT_EXTENSION[variant.format]}`,
    size: variant.data.byteLength
  }))

  const storage = requiredFilesPort(ctx)
  const stored: string[] = []
  let row: MediaRow
  try {
    await storage.put(storageKey, data, { contentType: info.mime })
    stored.push(storageKey)
    for (const [index, variant] of variants.entries()) {
      await storage.put(variant.storageKey, generated[index]!.data, { contentType: `image/${variant.format}` })
      stored.push(variant.storageKey)
    }
    row = await inTransaction(ctx, async (inTx) => {
      const tx = db(inTx)
      // The instance's limits (decision 0004 point 15): the original and every variant, and the database for what the team adds.
      await assertRoom(withDb(ctx, tx), 'storage', data.byteLength + variants.reduce((total, variant) => total + variant.size, 0))
      await assertTeamRoom(withDb(ctx, tx), ctx.actor)
      const [inserted] = await tx.insert(mediaTable).values({
        id,
        filename,
        storageKey,
        mime: info.mime,
        size: data.byteLength,
        width: info.width,
        height: info.height,
        alt: '',
        focal: null,
        variants,
        createdBy,
        createdAt: now
      }).returning()
      // The storage counter (RS5h): the original and every variant's bytes, in the write's transaction.
      await bumpCounter(tx, USAGE_OWNER, 'storage', data.byteLength + variants.reduce((total, variant) => total + variant.size, 0))
      // Audited by the `media.file.uploaded` event's audit line: `media.upload`.
      await emitEvent(withDb(ctx, tx), 'media.file.uploaded', { type: 'media', id }, { filename, mime: info.mime })
      return inserted!
    })
  } catch (error) {
    await deleteOrRemember(ctx, stored)
    throw error
  }

  const media = toMedia(storage, row)
  return media
}

/**
 * Loads an item of a content export's media library (decision 0007 point 11.12): its original through every check of an
 * upload (`uploadMedia`: its type sniffed, an SVG checked, an image's metadata stripped and its variants made again), with
 * its id, name and time kept, then its alt text in the default language and the others. Returns the item as stored, before its alt text.
 * - Permission: `media.upload`. VALIDATION when the file is not what the item says (another type), or for what an
 *   upload refuses.
 */
export async function importMedia(ctx: ServiceContext, item: { id: string, filename: string, type: string, createdAt: string, alt: Record<string, string> }, data: Uint8Array, defaultLanguage: string): Promise<Media> {
  assertCan(ctx.actor, 'media.upload')
  const id = normalizeUuid(item.id)
  if (!id) throw validation(INVALID_INPUT, `"${item.id}" is not a media id`)
  const stored = await storeUpload(ctx, { filename: item.filename, data }, { id, createdAt: new Date(item.createdAt) })
  if (stored.mime !== item.type) throw validation(INVALID_INPUT, `The file of "${item.filename}" is ${stored.mime}, not ${item.type}`)
  const alt = Object.entries(item.alt)
  if (alt.length) {
    await inTransaction(ctx, async (inTx) => {
      const tx = db(inTx)
      for (const [locale, text] of alt) {
        if (locale === defaultLanguage) await tx.update(mediaTable).set({ alt: text }).where(eq(mediaTable.id, id))
        else if (text) await tx.insert(mediaLocales).values({ parentId: id, locale, alt: text })
      }
    })
  }
  return stored
}

/**
 * Updates alt text (also in other languages), focal point or display filename.
 * - Permission: `media.update`. NOT_FOUND. Validate with `UpdateMediaInput`.
 * - **The AI changes alt text only** (the step `media.edit`, decision 0010 point 15): `focal` or `filename` from
 *   anyone without the step is FORBIDDEN (not silently dropped), and their alt text on an item published content uses
 *   a CONFLICT.
 * - Changing alt or focal affects the live site: request a rebuild when the item is used by published
 *   content (see `getMediaUsage`).
 * - `translations`: codes must be the site's other languages (VALIDATION); given languages are replaced, an empty
 *   alt removes one.
 * - Audit `media.update` with before/after alt.
 */
export async function updateMedia(ctx: ServiceContext, id: string, input: z.input<typeof UpdateMediaInput>): Promise<Media> {
  assertCan(ctx.actor, 'media.update')
  const changes = parseInput(UpdateMediaInput, input)
  if ((changes.focal !== undefined || changes.filename !== undefined) && !can(ctx.actor, 'media.edit')) {
    throw forbidden({ key: 'media.errors.aiAccountsAltOnly' }, 'AI team members may only change alt text')
  }
  if (changes.translations) {
    const others = new Set((await readLanguages(ctx)).others.map(other => other.code))
    const unknown = Object.keys(changes.translations).filter(code => !others.has(code))
    if (unknown.length) {
      throw validation(INVALID_INPUT, 'Invalid input', unknown.map(code => ({ path: `translations.${code}`, message: `The site has no language "${code}"` })))
    }
  }

  let changedLive = false
  const row = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const before = await findRow(tx, id, true)
    // Alt text has no drafts: on an image that published content uses, a change would reach the site with the next
    // rebuild, without a person publishing it. AI users may describe images that are not live yet; a person does the
    // rest (shade-docs: content/3.guide/7.ai/1.assistants.md: the live site never changes until a human publishes).
    // Checked with the item locked: a publish that uses it holds it (`FOR KEY SHARE`), so this waits and then sees it live.
    if (!can(ctx.actor, 'media.edit') && (await usageOf(tx, before.id)).some(use => use.in.includes('published'))) {
      throw conflict({ key: 'media.errors.liveAltText' }, 'This image is on the live site, so a person sets its alt text in the media library. AI team members may describe images that are not published yet.')
    }
    const set: Partial<MediaRow> = {}
    if (changes.alt !== undefined && changes.alt !== before.alt) set.alt = changes.alt
    if (changes.focal !== undefined && JSON.stringify(changes.focal) !== JSON.stringify(before.focal ?? null)) set.focal = changes.focal
    // A new name is cleaned as an uploaded one is: no folders, no control characters.
    const filename = changes.filename === undefined ? undefined : sanitizeFilename(changes.filename)
    if (filename !== undefined && filename !== before.filename) set.filename = filename

    // Languages whose alt text changes: code → new text ('' removes it).
    const current = (await loadTranslations(tx, [before.id])).get(before.id) ?? {}
    const translated = Object.entries(changes.translations ?? {})
      .filter(([code, { alt }]) => alt !== (current[code]?.alt ?? ''))
    if (!Object.keys(set).length && !translated.length) return before

    const [after] = Object.keys(set).length
      ? await tx.update(mediaTable).set(set).where(eq(mediaTable.id, before.id)).returning()
      : [before]
    for (const [locale, { alt }] of translated) {
      if (alt) {
        await tx.insert(mediaLocales).values({ parentId: before.id, locale, alt })
          .onConflictDoUpdate({ target: [mediaLocales.parentId, mediaLocales.locale], set: { alt } })
      } else {
        await tx.delete(mediaLocales).where(and(eq(mediaLocales.parentId, before.id), eq(mediaLocales.locale, locale)))
      }
    }
    const fields = [...Object.keys(set), ...translated.map(([code]) => `alt (${code})`)]
    // Audited by the `media.file.changed` event's audit line: `media.update`.
    await emitEvent(withDb(ctx, tx), 'media.file.changed', { type: 'media', id: before.id }, { filename: after!.filename, change: 'updated', summary: `Updated ${fields.join(', ')} of "${after!.filename}"` })
    changedLive = set.alt !== undefined || set.focal !== undefined || translated.length > 0
    return after!
  })

  if (changedLive && (await usageOf(db(ctx), row.id)).some(use => use.in.includes('published'))) {
    rebuildPortQuiet(ctx).request(`Media "${row.filename}" updated`, ctx.actor.id ?? null)
  }
  const [media] = await withTranslations(db(ctx), requiredFilesPort(ctx), [row])
  return media!
}

/**
 * Replaces a media item's file in place: every page, entry and setting that uses it shows the new file, with the
 * same alt texts and focal point. Permission `media.update` (not for the ai role: FORBIDDEN).
 * - The new file must be of the same kind (an image for an image, a PDF for a PDF): fields that take only images or
 *   only documents keep fitting. VALIDATION otherwise, and the same checks as an upload (size, sniffed type, metadata
 *   stripped, variants made).
 * - New storage keys (so caches never serve the old file), the old files deleted after the commit.
 * - Audited as `media.update` ("Replaced the file of …"); a rebuild is requested when published content uses it.
 */
export async function replaceMedia(ctx: ServiceContext, id: string, file: UploadedFile): Promise<Media> {
  assertCan(ctx.actor, 'media.update')
  if (!can(ctx.actor, 'media.edit')) throw forbidden({ key: 'media.errors.aiClientsAltOnly' }, 'AI clients may only change alt text')
  const row = await findRow(db(ctx), id)
  const filename = sanitizeFilename(file.filename)
  const playable = sniffPlayable(file.data)
  const max = maxUploadBytes(playable ?? '')
  if (file.data.byteLength > max) throw tooLarge(filename, max)
  const svg = !playable && looksLikeXml(file.data) ? checkedSvg(filename, file.data) : null
  const sniffed = playable || svg ? null : await readImageInfo(file.data)
  const document = !playable && !svg && !sniffed && isPdf(file.data)
  const font = !playable && !svg && !sniffed && !document && isWoff2(file.data)
  const fileMime = playable ?? (svg ? SVG_MIME : font ? 'font/woff2' : document ? 'application/pdf' : null)
  const was = replaceKindOf(row.mime)
  const mime = fileMime ?? (sniffed && (ALLOWED_IMAGE_MIME as readonly string[]).includes(sniffed.mime) ? sniffed.mime : null)
  // A file of another kind, or one not recognised in place of anything but an image, gets the kind's own refusal.
  if (mime ? replaceKindOf(mime).kind !== was.kind : was.kind !== 'image') throw validation({ key: `media.errors.${was.key}` }, was.text)
  if (!mime) throw validation({ key: 'media.errors.unsupportedType', params: { file: filename, types: UPLOAD_TYPES } }, `Unsupported file type for "${filename}": use ${UPLOAD_TYPES}`)

  return swapFile(ctx, row, { filename, data: file.data, image: fileMime ? null : sniffed!, fileMime: fileMime ?? 'application/pdf', ...(svg ? { size: svg } : {}), summary: `Replaced the file of "${row.filename}"`, rebuild: `Media "${filename}" replaced` })
}

/**
 * Crops an image to a rectangle of it (`x`, `y`, `width`, `height` as fractions of the image, 0–1): the stored
 * original is cut and its variants made again, in place like a replacement. The focal point is reset (it was a point
 * of the old picture). Permission `media.update` (not for the ai role). VALIDATION for a PDF, an animated GIF, or a
 * rectangle outside the image or under 10 pixels a side.
 */
export async function cropMedia(ctx: ServiceContext, id: string, input: z.input<typeof CropMediaInput>): Promise<Media> {
  assertCan(ctx.actor, 'media.update')
  if (!can(ctx.actor, 'media.edit')) throw forbidden({ key: 'media.errors.aiClientsAltOnly' }, 'AI clients may only change alt text')
  const crop = parseInput(CropMediaInput, input)
  const row = await findRow(db(ctx), id)
  if (!row.mime.startsWith('image/') || row.mime === 'image/gif' || row.mime === SVG_MIME) throw validation({ key: 'media.errors.cropImagesOnly' }, 'Only photos and pictures can be cropped (not PDFs, GIFs or SVGs)')
  // The edges are rounded, not the sizes: a rectangle from a pixel edge to the image's edge always fits.
  const left = Math.floor(crop.x * row.width)
  const top = Math.floor(crop.y * row.height)
  const right = Math.min(Math.round((crop.x + crop.width) * row.width), row.width)
  const bottom = Math.min(Math.round((crop.y + crop.height) * row.height), row.height)
  const rect = { left, top, width: right - left, height: bottom - top }
  if (crop.x + crop.width > 1 + 1e-9 || crop.y + crop.height > 1 + 1e-9) {
    throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'width', message: 'Choose a part inside the image', key: 'media.errors.cropOutside' }])
  }
  if (rect.width < 10 || rect.height < 10) {
    throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'width', message: 'Choose a part of the image of at least 10 pixels a side', key: 'media.errors.cropTooSmall' }])
  }
  const original = await requiredFilesPort(ctx).get(row.storageKey)
  if (!original) throw notFound({ key: 'media.errors.fileMissing' }, 'The stored file is missing')
  // An animation of any format (a WebP too) would be cut to its first frame: refused, as a GIF is.
  if (await isAnimated(original)) throw validation({ key: 'media.errors.cropImagesOnly' }, 'Only photos and pictures can be cropped (not PDFs, GIFs or SVGs)')
  const data = await cropImage(original, row.mime, rect)
  const info = await readImageInfo(data)
  if (!info) throw validation({ key: 'media.errors.cropFailed' }, 'The image could not be cropped')
  return swapFile(ctx, row, { filename: row.filename, data, image: info, summary: `Cropped "${row.filename}" to ${rect.width} × ${rect.height}`, rebuild: `Media "${row.filename}" cropped`, resetFocal: true })
}

/**
 * Puts a new file under an existing media item: stored under new keys (an image with metadata stripped and variants
 * made), the row updated and audited in one transaction, the old files deleted after it, and a rebuild requested when
 * published content uses the item.
 */
async function swapFile(
  ctx: ServiceContext,
  row: MediaRow,
  file: { filename: string, data: Uint8Array, image: ImageInfo | null, fileMime?: keyof typeof FILE_KINDS, size?: { width: number, height: number }, summary: string, rebuild: string, resetFocal?: boolean }
): Promise<Media> {
  const now = new Date()
  const base = `media/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${row.id}-${now.getTime().toString(36)}`
  const storage = requiredFilesPort(ctx)
  const stored: string[] = []
  let set: Partial<MediaRow>
  try {
    if (!file.image) {
      const mime = file.fileMime ?? 'application/pdf'
      const key = `${base}.${FILE_KINDS[mime]}`
      await storage.put(key, file.data, { contentType: mime })
      stored.push(key)
      set = { storageKey: key, mime, size: file.data.byteLength, width: file.size?.width ?? 0, height: file.size?.height ?? 0, variants: [] }
    } else {
      const data = await stripMetadata(file.data, file.image.mime)
      const info = (await readImageInfo(data)) ?? file.image
      const generated = await createVariants(data, info, IMAGE_VARIANT_WIDTHS)
      const variants: MediaVariant[] = generated.map(variant => ({ width: variant.width, height: variant.height, format: variant.format, storageKey: `${base}-${variant.width}.${VARIANT_EXTENSION[variant.format]}`, size: variant.data.byteLength }))
      await storage.put(`${base}.${EXTENSION[info.mime]}`, data, { contentType: info.mime })
      stored.push(`${base}.${EXTENSION[info.mime]}`)
      for (const [index, variant] of variants.entries()) {
        await storage.put(variant.storageKey, generated[index]!.data, { contentType: `image/${variant.format}` })
        stored.push(variant.storageKey)
      }
      set = { storageKey: `${base}.${EXTENSION[info.mime]}`, mime: info.mime, size: data.byteLength, width: info.width, height: info.height, variants }
    }
  } catch (error) {
    await deleteOrRemember(ctx, stored)
    throw error
  }

  let updated: MediaRow
  try {
    updated = await inTransaction(ctx, async (inTx) => {
      const tx = db(inTx)
      // The item as it is now, locked: deleted meanwhile is NOT_FOUND, and another replace or crop that changed its
      // file meanwhile is CONFLICT, so neither change is lost and no file is left behind.
      const current = await findRow(tx, row.id, true)
      if (current.storageKey !== row.storageKey) throw conflict({ key: 'media.errors.changedMeanwhile' }, 'This file was changed by someone else just now. Reload and try again.')
      // The storage limit (decision 0004 point 15), for what the new file adds over the old one.
      const bytesOf = (sized: { size?: number, variants?: readonly { size: number }[] }) => (sized.size ?? 0) + (sized.variants ?? []).reduce((total, variant) => total + variant.size, 0)
      const growth = bytesOf(set) - bytesOf(current)
      if (growth > 0) await assertRoom(withDb(ctx, tx), 'storage', growth)
      const [after] = await tx.update(mediaTable).set({ ...set, filename: file.filename, ...(file.resetFocal ? { focal: null } : {}) }).where(eq(mediaTable.id, row.id)).returning()
      // The storage counter (RS5h): what the new file adds over the old one, in the same transaction.
      await bumpCounter(tx, USAGE_OWNER, 'storage', growth)
      // Audited by the `media.file.changed` event's audit line: `media.update`.
      await emitEvent(withDb(ctx, tx), 'media.file.changed', { type: 'media', id: row.id }, { filename: after!.filename, change: 'replaced', summary: file.summary })
      return after!
    })
  } catch (error) {
    await deleteOrRemember(ctx, stored)
    throw error
  }
  // The old files go once the new ones are in use.
  await deleteOrRemember(ctx, [row.storageKey, ...(row.variants as MediaVariant[]).map(variant => variant.storageKey)])
  if ((await usageOf(db(ctx), row.id)).some(use => use.in.includes('published'))) rebuildPortQuiet(ctx).request(file.rebuild, ctx.actor?.id ?? null)
  const [media] = await withTranslations(db(ctx), storage, [updated])
  return media!
}

/**
 * Finds every reference to a media item.
 * - Permission: `media.read`. NOT_FOUND.
 * - Image/file fields of every collection (main tables = working copies, versions = published version only),
 *   `mediaId`s inside trees, and `settings.defaultSeo.image`. Older history does not count.
 * - Each hit names the entry (title, or the singleton's name) and the field paths (`seo.image`, `content`).
 */
export async function getMediaUsage(ctx: ServiceContext, id: string): Promise<MediaUsage[]> {
  assertCan(ctx.actor, 'media.read')
  const row = await findRow(db(ctx), id)
  return usageOf(db(ctx), row.id)
}

/**
 * The media library's items nothing uses (RS5f): no entry (working copy or published version), no settings' social
 * image and no module's own use refers to them — the references index says so in one query. Permission: `media.read`.
 * The screen is after 0.1.0; this is the query.
 */
export async function listUnusedMedia(ctx: ServiceContext): Promise<Media[]> {
  assertCan(ctx.actor, 'media.read')
  return withTranslations(db(ctx), requiredFilesPort(ctx), await unusedMediaOf(db(ctx)))
}

/**
 * Retries deleting the storage files whose delete failed (`media_orphans`): a file that is gone now is forgotten,
 * one that still fails counts an attempt and waits for the next run. Runs as the system.
 */
export async function deleteOrphanedFiles(ctx: ServiceContext): Promise<{ deleted: number, failed: number }> {
  const rows = await db(ctx).select().from(mediaOrphans).limit(500)
  const storage = requiredFilesPort(ctx)
  const gone: string[] = []
  for (const row of rows) {
    try {
      await storage.delete(row.storageKey)
      await db(ctx).delete(mediaOrphans).where(eq(mediaOrphans.storageKey, row.storageKey))
      gone.push(row.storageKey)
    } catch {
      await db(ctx).update(mediaOrphans).set({ attempts: row.attempts + 1 }).where(eq(mediaOrphans.storageKey, row.storageKey))
    }
  }
  // A CDN in front of the files purges their addresses (decision 0016 point 11.3): retention's trash ends here.
  await mediaFilesDeleted(ctx, gone)
  return { deleted: gone.length, failed: rows.length - gone.length }
}

/** The job that removes left-behind files: hourly, on the worker container role only, with the other core jobs. */
export const MEDIA_ORPHANS_SCHEDULE = {
  name: 'media.orphans',
  intervalMs: 60 * 60_000,
  run: async (ctx: ServiceContext): Promise<void> => {
    await deleteOrphanedFiles(ctx)
  }
}

// The worker runs it with core's other schedules (`coreSchedules`).
registerCoreSchedule(MEDIA_ORPHANS_SCHEDULE)
