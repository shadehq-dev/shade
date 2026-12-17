import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import type { TeamMember } from '../../../../../modules/team/team/shared/auth.ts'
import type { ErrorCode } from '../../../../../kernel/common.ts'
import { eq, sql } from 'drizzle-orm'
import sharp from 'sharp'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { defineModule } from '../../../../../kernel/modules/define.ts'
import { loadEntryProbe, PAGES, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { createLocalFiles } from '../../../../../modules/media/media/server/files/index.ts'
import { registerServicePortsFor, requiredFilesPort } from '../../../../../kernel/service-ports.ts'
import type { FilesDriver } from '../../../../../kernel/ports.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../kernel/actor.ts'
import { mediaBriefsOf } from '../../../../../modules/media/media/server/directory.ts'
import { getPublicMedia } from '../../../../../modules/media/media/server/public.ts'
import { deleteMedia, purgeMedia } from '../../../../../modules/media/media/server/trash.ts'
import { deleteOrphanedFiles, findMediaTypes, getMedia, getMediaUsage, listMedia, cropMedia, replaceMedia, updateMedia, uploadMedia } from '../../../../../modules/media/media/server/media.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { createEntry, getEntry, publishEntry, saveEntry } from '../../../../../modules/content/entries/server/index.ts'
import { updateSettings } from '../../../../../modules/settings/settings/server/settings.ts'
import { createTeamMember } from '../../../../../modules/team/team/server/team.ts'
import { log } from '../../../../../kernel/log.ts'
import { setLimits } from '../../../../../modules/operations/limits/server/limits.ts'
import { trace } from '../../../../../kernel/trace.ts'

// Integration tests against Postgres (kernel/db/testing.ts).

const photo = async (width: number, height: number, format: 'jpeg' | 'png' = 'jpeg') => new Uint8Array(
  await sharp({ create: { width, height, channels: 3, background: '#3a7' } })[format]()
    .withExif({ IFD0: { Copyright: 'GPS 52.37N 4.89E' } })
    .toBuffer()
)

describe('media service', () => {
  let test: TestDatabase
  let root: string
  let rebuilds: string[]
  /** The events the changes wrote (decision 0014): what the modules hear in `on`. */
  const eventNames = async () => (await test.owner.select({ name: tables.events.name }).from(tables.events)).map(row => row.name)

  /** The media item a module says it uses beyond its collections (the `mediaUsers` feature part): a theme's web font. */
  let fontInUse: string | null = null
  const fontProbe = defineModule({
    name: 'font-probe',
    version: '0.1.0',
    shade: '*',
    description: 'Test only: uses a web font of the library',
    mediaUsers: async (_db, mediaId) => (mediaId === fontInUse ? [{ title: 'Theme', locations: ['webFonts.Inter'] }] : [])
  })

  afterAll(() => {
    resetEntryProbe()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    fontInUse = null
    await loadEntryProbe(test, { plugins: [fontProbe] })
    root = await mkdtemp(path.join(tmpdir(), 'shade-media-'))
    rebuilds = []
  })
  afterEach(async () => {
    await test.drop()
    await rm(root, { recursive: true, force: true })
  })

  // RS10f: the service ports are registered with the kernel for the context, not fields of it.
  const context = (actor: ServiceContext['actor'] = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }): ServiceContext => registerServicePortsFor({
    db: test.db,
    log,
    trace,
    actor,
    via: 'admin'
  } as ServiceContext, {
    files: createLocalFiles({ root, publicBaseUrl: 'https://admin.example.com/uploads' }),
    rebuild: { request: (reason: string) => void rebuilds.push(reason), flush: async () => {} }
  })
  const admin = () => context()
  const as = (user: TeamMember) => context({ id: user.id, role: user.role, name: user.name })

  async function expectCode(promise: Promise<unknown>, code: ErrorCode) {
    const error = await promise.then(() => null, (e: unknown) => e)
    expect(error).toMatchObject({ name: 'ShadeError', code })
    return error as { message: string }
  }

  const files = async () => (await readdir(root, { recursive: true })).filter(name => /\.\w+$/.test(name)).length

  it('uploads with a sniffed type, stripped metadata and variants', async () => {
    const media = await uploadMedia(admin(), { filename: '../../holiday\u0007.png', claimedMime: 'image/png', data: await photo(700, 350) })
    expect(media).toMatchObject({ filename: 'holiday.png', mime: 'image/jpeg', width: 700, height: 350, alt: '', focal: null })
    expect(media.storageKey).toMatch(/^media\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.jpg$/)
    expect(media.url).toBe(`https://admin.example.com/uploads/${media.storageKey}`)
    expect(media.variants.map(v => `${v.width}.${v.format}`)).toEqual(['320.avif', '320.webp', '640.avif', '640.webp', '700.avif', '700.webp'])
    expect(await files()).toBe(7)

    const stored = await requiredFilesPort(context()).get(media.storageKey)
    expect(Buffer.from(stored!).includes('GPS 52.37N')).toBe(false)
    expect(await eventNames()).toEqual(['media.file.uploaded'])
    expect(await getMedia(admin(), media.id)).toEqual(media)
  })

  it('refuses files that are not allowed images, whatever they claim', async () => {
    await expectCode(uploadMedia(admin(), { filename: 'x.png', claimedMime: 'image/png', data: new TextEncoder().encode('<svg/>') }), 'VALIDATION')
    const tiff = new Uint8Array(await sharp({ create: { width: 4, height: 4, channels: 3, background: '#000' } }).tiff().toBuffer())
    await expectCode(uploadMedia(admin(), { filename: 'scan.jpg', claimedMime: 'image/jpeg', data: tiff }), 'VALIDATION')
    expect(await files()).toBe(0)
  })

  it('refuses an upload past the storage limit and keeps what is there; deleting forever makes room, the trash does not (decision 0004 point 15)', async () => {
    const pdf = new Uint8Array(await readFile(new URL('../../../../../../e2e/fixtures/prijslijst.pdf', import.meta.url)))
    // A document of 600 KB: the PDF with room after it.
    const big = new Uint8Array(600 * 1024)
    big.set(pdf)
    setLimits({ storage: 1 })
    try {
      const first = await uploadMedia(admin(), { filename: 'een.pdf', data: big })
      const error = await expectCode(uploadMedia(admin(), { filename: 'twee.pdf', data: big }), 'CONFLICT')
      expect(error).toMatchObject({ key: 'limits.errors.storage' })
      expect(await files()).toBe(1)
      await deleteMedia(admin(), first.id)
      await expectCode(uploadMedia(admin(), { filename: 'twee.pdf', data: big }), 'CONFLICT')
      await purgeMedia(admin(), first.id)
      await uploadMedia(admin(), { filename: 'twee.pdf', data: big })
    } finally {
      setLimits()
    }
  })

  it('keeps PDFs as documents: recognised by content, no variants, no alt text needed', async () => {
    const pdf = new Uint8Array(await readFile(new URL('../../../../../../e2e/fixtures/prijslijst.pdf', import.meta.url)))
    // Whatever name or type it claims, its content decides.
    const document = await uploadMedia(admin(), { filename: 'prijslijst.png', claimedMime: 'image/png', data: pdf })
    expect(document).toMatchObject({ mime: 'application/pdf', width: 0, height: 0, variants: [], size: pdf.byteLength })
    expect(document.url).toMatch(/\.pdf$/)
    expect(await files()).toBe(1)
    // Text that merely calls itself a PDF is refused.
    await expectCode(uploadMedia(admin(), { filename: 'fake.pdf', claimedMime: 'application/pdf', data: new TextEncoder().encode('hello') }), 'VALIDATION')

    await uploadMedia(admin(), { filename: 'logo.png', data: await photo(40, 40, 'png') })
    expect((await listMedia(admin(), { mime: 'application/pdf' })).items.map(m => m.filename)).toEqual(['prijslijst.png'])
    // Only images need alt text.
    expect((await listMedia(admin(), { missingAlt: 'true' })).items.map(m => m.filename)).toEqual(['logo.png'])
    // Each file's type for a check, by the ids as given; ids that are no file, or no uuid, are left out.
    const types = await findMediaTypes(test, [document.id.toUpperCase(), '7d2f9a2e-1c4b-4c8e-9a51-3f0f1b2c3d4e', 'nope'])
    expect([...types]).toEqual([[document.id.toUpperCase(), 'application/pdf']])
  })

  it('replaces a file in place: same id, alt and focal point, new files, the old ones gone', async () => {
    const media = await uploadMedia(admin(), { filename: 'team.jpg', data: await photo(700, 350) })
    await updateMedia(admin(), media.id, { alt: 'Het team', focal: { x: 0.2, y: 0.3 } })
    const replaced = await replaceMedia(admin(), media.id, { filename: 'team-2026.png', data: await photo(400, 400, 'png') })
    expect(replaced).toMatchObject({ id: media.id, filename: 'team-2026.png', mime: 'image/png', width: 400, height: 400, alt: 'Het team', focal: { x: 0.2, y: 0.3 } })
    expect(replaced.storageKey).not.toBe(media.storageKey)
    expect(await requiredFilesPort(context()).get(media.storageKey)).toBeNull()
    expect(await files()).toBe(1 + replaced.variants.length)

    // An image stays an image (and a PDF a PDF); AI clients may not replace files.
    const pdf = new Uint8Array(await readFile(new URL('../../../../../../e2e/fixtures/prijslijst.pdf', import.meta.url)))
    await expectCode(replaceMedia(admin(), media.id, { filename: 'prijslijst.pdf', data: pdf }), 'VALIDATION')
    const ai = await createTeamMember(admin(), { email: 'ai-replace@example.com', name: 'AI', role: 'ai' })
    await expectCode(replaceMedia(as(ai), media.id, { filename: 'x.jpg', data: await photo(20, 20) }), 'FORBIDDEN')
  })

  it('crops an image in place, and resets its focal point', async () => {
    const media = await uploadMedia(admin(), { filename: 'voorbeeld.jpg', data: await photo(800, 400) })
    await updateMedia(admin(), media.id, { alt: 'De voorbeeld', focal: { x: 0.9, y: 0.9 } })
    const cropped = await cropMedia(admin(), media.id, { x: 0.25, y: 0, width: 0.5, height: 1 })
    expect(cropped).toMatchObject({ id: media.id, width: 400, height: 400, alt: 'De voorbeeld', focal: null })
    expect(cropped.variants.map(variant => variant.width)).toContain(320)
    await expectCode(cropMedia(admin(), media.id, { x: 0.9, y: 0, width: 0.5, height: 1 }), 'VALIDATION')
    await expectCode(cropMedia(admin(), media.id, { x: 0, y: 0, width: 0.001, height: 1 }), 'VALIDATION')
  })

  it('keeps SVG images that pass the check as they are: no variants, never cropped; refuses the others', async () => {
    const logo = '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 40"><rect width="120" height="40" fill="#171717"/></svg>\n'
    // Whatever name or type it claims, its content decides.
    const media = await uploadMedia(admin(), { filename: 'voorbeeld-logo.png', claimedMime: 'image/png', data: new TextEncoder().encode(logo) })
    expect(media).toMatchObject({ mime: 'image/svg+xml', width: 120, height: 40, alt: '', variants: [], size: logo.length })
    expect(media.storageKey).toMatch(/^media\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.svg$/)
    // Stored byte for byte: refused or kept, never rewritten.
    expect(new TextDecoder().decode((await requiredFilesPort(context()).get(media.storageKey))!)).toBe(logo)
    expect(await files()).toBe(1)
    // An image: it needs alt text, and is listed with the images.
    expect((await listMedia(admin(), { missingAlt: 'true' })).items.map(m => m.id)).toEqual([media.id])
    expect((await listMedia(admin(), { mime: 'image/*' })).items.map(m => m.id)).toEqual([media.id])
    await expectCode(cropMedia(admin(), media.id, { x: 0, y: 0, width: 0.5, height: 1 }), 'VALIDATION')

    // A hostile one is refused with its reason, and nothing is stored.
    const error = await uploadMedia(admin(), { filename: 'x.svg', data: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1">\n<rect onclick="alert(1)"/></svg>') }).then(() => null, (e: unknown) => e)
    expect(error).toMatchObject({ code: 'VALIDATION', key: 'media.errors.svg.event', params: { file: 'x.svg', name: 'onclick', line: 2 } })
    expect(await files()).toBe(1)

    // Replaced: an SVG by a photo and back, both images.
    const photoed = await replaceMedia(admin(), media.id, { filename: 'logo.png', data: await photo(60, 20, 'png') })
    expect(photoed).toMatchObject({ mime: 'image/png', width: 60, height: 20 })
    const again = await replaceMedia(admin(), media.id, { filename: 'logo.svg', data: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="30" height="10"/>') })
    expect(again).toMatchObject({ mime: 'image/svg+xml', width: 30, height: 10, variants: [] })
    expect(await files()).toBe(1)
    await expectCode(replaceMedia(admin(), media.id, { filename: 'y.svg', data: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><script/></svg>') }), 'VALIDATION')
  })

  it('keeps WOFF2 web fonts, which may not be deleted while a plugin uses them', async () => {
    // A stand-in with the WOFF2 signature: the library recognises fonts by it, like PDFs by theirs.
    const woff2 = new Uint8Array(64)
    woff2.set([0x77, 0x4F, 0x46, 0x32])
    const font = await uploadMedia(admin(), { filename: 'Inter-Variable.woff2', claimedMime: 'image/png', data: woff2 })
    expect(font).toMatchObject({ mime: 'font/woff2', width: 0, height: 0, variants: [] })
    expect(font.storageKey).toMatch(/\.woff2$/)
    expect((await listMedia(admin(), { mime: 'font/woff2' })).items.map(item => item.id)).toEqual([font.id])

    // A module uses it beyond its collections (decision 0012: the website module's theme): a use like any other.
    expect(await getMediaUsage(admin(), font.id)).toEqual([])
    fontInUse = font.id
    expect(await getMediaUsage(admin(), font.id)).toEqual([{ kind: 'package', collection: null, id: 'font-probe', title: 'Theme', in: ['latest', 'published'], locations: ['webFonts.Inter'] }])
    await expectCode(deleteMedia(admin(), font.id), 'CONFLICT')
    // A font is replaced by a font, never by an image; replacing it rebuilds the site: the module's use is live.
    await expectCode(replaceMedia(admin(), font.id, { filename: 'x.png', data: await photo(20, 20, 'png') }), 'VALIDATION')
    rebuilds.length = 0
    expect((await replaceMedia(admin(), font.id, { filename: 'Inter-2.woff2', data: woff2 })).mime).toBe('font/woff2')
    expect(rebuilds).toHaveLength(1)
  })

  it('keeps video, audio and captions as uploaded, by their signature, with a larger limit for video and audio', async () => {
    const mp4 = new Uint8Array(1024)
    mp4.set([0, 0, 0, 0x18, ...new TextEncoder().encode('ftypisom')])
    const video = await uploadMedia(admin(), { filename: 'intro.png', claimedMime: 'image/png', data: mp4 })
    expect(video).toMatchObject({ mime: 'video/mp4', width: 0, height: 0, variants: [], size: 1024 })
    expect(video.storageKey).toMatch(/\.mp4$/)
    // Kept byte for byte: SHADE doesn't decode, strip or re-encode it.
    expect(new Uint8Array((await requiredFilesPort(context()).get(video.storageKey))!)).toEqual(mp4)
    const mp3 = await uploadMedia(admin(), { filename: 'jingle.mp3', data: new Uint8Array([...new TextEncoder().encode('ID3'), 4, 0, 0, 0, 0, 0, 0]) })
    expect(mp3).toMatchObject({ mime: 'audio/mpeg' })
    const vtt = await uploadMedia(admin(), { filename: 'intro.nl.vtt', claimedMime: 'text/html', data: new TextEncoder().encode('WEBVTT\n\n00:00.000 --> 00:02.000\nWelkom') })
    expect(vtt).toMatchObject({ mime: 'text/vtt' })
    expect(vtt.storageKey).toMatch(/\.vtt$/)
    expect((await listMedia(admin(), { mime: 'video/*' })).items.map(item => item.id)).toEqual([video.id])
    // Neither needs alt text.
    expect((await listMedia(admin(), { missingAlt: 'true' })).items).toEqual([])

    // Video and audio up to 100 MB, captions (like images) up to 20 MB.
    const big = new Uint8Array(21 * 1024 * 1024)
    big.set(mp4.subarray(0, 12))
    expect(await uploadMedia(admin(), { filename: 'film.mp4', data: big })).toMatchObject({ mime: 'video/mp4' })
    big.set(new TextEncoder().encode('WEBVTT\n'))
    const refused = await expectCode(uploadMedia(admin(), { filename: 'long.vtt', data: big }), 'VALIDATION')
    expect(refused.message).toContain('20 MB')
    const huge = new Uint8Array(101 * 1024 * 1024)
    huge.set(mp4.subarray(0, 12))
    expect((await expectCode(uploadMedia(admin(), { filename: 'huge.mp4', data: huge }), 'VALIDATION')).message).toContain('100 MB')

    // A video is replaced by a video (MP4 or WebM), captions by captions; never by another kind.
    const webm = new Uint8Array([0x1A, 0x45, 0xDF, 0xA3, 0x9F, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x84, ...new TextEncoder().encode('webm'), 0, 0, 0, 0])
    expect((await replaceMedia(admin(), video.id, { filename: 'intro.webm', data: webm })).mime).toBe('video/webm')
    await expectCode(replaceMedia(admin(), video.id, { filename: 'jingle.mp3', data: new Uint8Array([...new TextEncoder().encode('ID3'), 4, 0, 0, 0]) }), 'VALIDATION')
    await expectCode(replaceMedia(admin(), video.id, { filename: 'x.png', data: await photo(20, 20, 'png') }), 'VALIDATION')
    await expectCode(replaceMedia(admin(), vtt.id, { filename: 'notes.txt', data: new TextEncoder().encode('hello') }), 'VALIDATION')
    expect((await replaceMedia(admin(), vtt.id, { filename: 'intro.en.vtt', data: new TextEncoder().encode('WEBVTT') })).mime).toBe('text/vtt')
  })

  it('sorts the library by date, name or size', async () => {
    await uploadMedia(admin(), { filename: 'b-groot.jpg', data: await photo(600, 600) })
    await uploadMedia(admin(), { filename: 'A-klein.jpg', data: await photo(20, 20) })
    const names = async (sort?: string) => (await listMedia(admin(), sort ? { sort } : {})).items.map(item => item.filename)
    expect(await names()).toEqual(['A-klein.jpg', 'b-groot.jpg'])
    expect(await names('createdAt')).toEqual(['b-groot.jpg', 'A-klein.jpg'])
    expect(await names('filename')).toEqual(['A-klein.jpg', 'b-groot.jpg'])
    expect(await names('-size')).toEqual(['b-groot.jpg', 'A-klein.jpg'])
    await expectCode(listMedia(admin(), { sort: 'nope' }), 'VALIDATION')
  })

  it('lists with search, type and missing-alt filters', async () => {
    const a = await uploadMedia(admin(), { filename: 'team.jpg', data: await photo(40, 40) })
    await uploadMedia(admin(), { filename: 'logo.png', data: await photo(40, 40, 'png') })
    await updateMedia(admin(), a.id, { alt: 'The whole team' })

    expect((await listMedia(admin(), {})).items.map(m => m.filename)).toEqual(['logo.png', 'team.jpg'])
    expect((await listMedia(admin(), { search: 'WHOLE' })).items.map(m => m.filename)).toEqual(['team.jpg'])
    expect((await listMedia(admin(), { mime: 'image/png' })).total).toBe(1)
    expect((await listMedia(admin(), { mime: 'image/*' })).total).toBe(2)
    expect((await listMedia(admin(), { missingAlt: 'true' })).items.map(m => m.filename)).toEqual(['logo.png'])
  })

  it('lets AI team members change alt text only', async () => {
    const ai = await createTeamMember(admin(), { email: 'bot@example.com', name: 'Bot', role: 'ai' })
    const media = await uploadMedia(admin(), { filename: 'a.jpg', data: await photo(20, 20) })
    expect((await updateMedia(as(ai), media.id, { alt: 'A green square' })).alt).toBe('A green square')
    await expectCode(updateMedia(as(ai), media.id, { focal: { x: 0.2, y: 0.8 } }), 'FORBIDDEN')
    await expectCode(updateMedia(as(ai), media.id, { alt: 'x', filename: 'b.jpg' }), 'FORBIDDEN')
    await expectCode(uploadMedia(as(ai), { filename: 'c.jpg', data: await photo(20, 20) }), 'FORBIDDEN')
    await expectCode(deleteMedia(as(ai), media.id), 'FORBIDDEN')
  })

  it('keeps the AI, by its MCP token too, to alt text: a focal point, a name, a replaced or cropped file are a person\'s', async () => {
    const ai = await createTeamMember(admin(), { email: 'bot@example.com', name: 'Bot', role: 'ai' })
    const media = await uploadMedia(admin(), { filename: 'a.jpg', data: await photo(40, 40) })
    for (const actor of [{ id: ai.id, role: 'ai', name: ai.name }, { id: ai.id, role: 'ai', name: ai.name, token: { kind: 'mcp', actions: [] } }] satisfies ServiceContext['actor'][]) {
      const bot = context(actor)
      await expect(updateMedia(bot, media.id, { focal: { x: 0.2, y: 0.8 } })).rejects.toMatchObject({ code: 'FORBIDDEN', key: 'media.errors.aiAccountsAltOnly' })
      await expect(updateMedia(bot, media.id, { filename: 'b.jpg' })).rejects.toMatchObject({ code: 'FORBIDDEN', key: 'media.errors.aiAccountsAltOnly' })
      await expect(replaceMedia(bot, media.id, { filename: 'b.jpg', data: await photo(20, 20) })).rejects.toMatchObject({ code: 'FORBIDDEN', key: 'media.errors.aiClientsAltOnly' })
      await expect(cropMedia(bot, media.id, { x: 0, y: 0, width: 0.5, height: 0.5 })).rejects.toMatchObject({ code: 'FORBIDDEN', key: 'media.errors.aiClientsAltOnly' })
      expect((await updateMedia(bot, media.id, { alt: 'A green square' })).alt).toBe('A green square')
    }
    // Anyone else holding `media.update` may: an editor, and an editor's automation token.
    const editor = await createTeamMember(admin(), { email: 'eva@example.com', name: 'Eva', role: 'editor', password: 'a-long-enough-password' })
    expect((await updateMedia(as(editor), media.id, { focal: { x: 0.2, y: 0.8 } })).focal).toEqual({ x: 0.2, y: 0.8 })
    const token = context({ id: editor.id, role: 'editor', name: editor.name, token: { kind: 'automation', actions: ['media.update'] } })
    expect((await cropMedia(token, media.id, { x: 0, y: 0, width: 0.5, height: 0.5 })).width).toBe(20)
  })

  it('refuses an AI\'s alt text on an image a person put live while it was being checked (concurrency pass)', async () => {
    const ai = await createTeamMember(admin(), { email: 'bot@example.com', name: 'Bot', role: 'ai' })
    const media = await uploadMedia(admin(), { filename: 'hero.jpg', data: await photo(40, 40) })
    await updateMedia(admin(), media.id, { alt: 'Our office' })
    const page = await createEntry(admin(), PAGES, { data: { title: 'About', slug: 'about', seo: { image: { mediaId: media.id } } } })
    // The AI's change passed its first checks; the page goes live before its transaction starts.
    const publishedMeanwhile = Object.create(test.db, {
      transaction: { value: async (run: (tx: unknown) => Promise<unknown>, config?: unknown) => {
        await publishEntry(admin(), PAGES, page.id, {})
        return test.db.transaction(run as never, config as never)
      } }
    }) as typeof test.db
    await expectCode(updateMedia(Object.create(as(ai), { db: { value: publishedMeanwhile } }) as ServiceContext, media.id, { alt: 'A desk' }), 'CONFLICT')
    expect((await getMedia(admin(), media.id)).alt).toBe('Our office')
  })

  it('keeps alt text per language', async () => {
    await updateSettings(admin(), { languages: { default: 'nl', others: [{ code: 'en', visible: true }, { code: 'de', visible: false }] } })
    const media = await uploadMedia(admin(), { filename: 'team.jpg', data: await photo(20, 20) })
    expect(media.translations).toEqual({})

    const updated = await updateMedia(admin(), media.id, { alt: 'Ons team', translations: { en: { alt: 'Our team' }, de: { alt: '' } } })
    expect(updated).toMatchObject({ alt: 'Ons team', translations: { en: { alt: 'Our team' } } })
    expect((await updateMedia(admin(), media.id, { translations: { de: { alt: 'Unser Team' } } })).translations)
      .toEqual({ en: { alt: 'Our team' }, de: { alt: 'Unser Team' } })
    expect((await listMedia(admin(), {})).items[0]!.translations).toEqual({ en: { alt: 'Our team' }, de: { alt: 'Unser Team' } })

    // An empty alt removes that language; AI team members may translate too; unknown languages are refused.
    const ai = await createTeamMember(admin(), { email: 'bot@example.com', name: 'Bot', role: 'ai' })
    expect((await updateMedia(as(ai), media.id, { translations: { en: { alt: '' }, de: { alt: 'Unser Team!' } } })).translations)
      .toEqual({ de: { alt: 'Unser Team!' } })
    await expectCode(updateMedia(admin(), media.id, { translations: { fr: { alt: 'Notre équipe' } } }), 'VALIDATION')
    expect((await getMedia(admin(), media.id)).translations).toEqual({ de: { alt: 'Unser Team!' } })
    // Missing alt text in any site language counts as missing (decision 21): English is gone now.
    expect((await listMedia(admin(), { missingAlt: 'true' })).items.map(m => m.filename)).toEqual(['team.jpg'])
    await updateMedia(admin(), media.id, { translations: { en: { alt: 'Our team' } } })
    expect((await listMedia(admin(), { missingAlt: 'true' })).items).toEqual([])
  })

  it('reports usage, guards deletes and rebuilds the site when live images change', async () => {
    const media = await uploadMedia(admin(), { filename: 'hero.jpg', data: await photo(40, 40) })
    const page = await createEntry(admin(), PAGES, { data: { title: 'About', slug: 'about', seo: { image: { mediaId: media.id } } } })
    expect(await getMediaUsage(admin(), media.id)).toEqual([
      { kind: 'entry', collection: PAGES, id: page.id, title: 'About', in: ['latest'], locations: ['seo.image'] }
    ])

    // Publishing needs alt text first.
    await expectCode(publishEntry(admin(), PAGES, page.id, {}), 'VALIDATION')
    await updateMedia(admin(), media.id, { alt: 'Our office' })
    expect(rebuilds).toEqual([])
    await publishEntry(admin(), PAGES, page.id, {})
    rebuilds.length = 0
    await updateMedia(admin(), media.id, { focal: { x: 0.5, y: 0.25 } })
    expect(rebuilds).toEqual(['Media "hero.jpg" updated'])

    // Removed from the draft but still in the published version: still in use.
    const live = await getEntry(admin(), PAGES, page.id)
    await saveEntry(admin(), PAGES, page.id, {
      data: { ...live.data, seo: { ...(live.data.seo as object), image: null }, content: { version: 2, nodes: [{ id: 'h1', type: 'element', tag: 'h1', children: [{ id: 'h1-text', type: 'text', value: { kind: 'literal', value: { nl: 'Pending' } } }] }] } },
      baseVersionId: live.meta.latestVersionId
    })
    expect((await getMediaUsage(admin(), media.id))[0]).toMatchObject({ in: ['published'] })
    const error = await expectCode(deleteMedia(admin(), media.id), 'CONFLICT')
    expect(error.message).toContain('About')

    // The default social image counts too.
    await updateSettings(admin(), { defaultSeo: { titleTemplate: '%s', description: '', image: { mediaId: media.id } } })
    expect((await getMediaUsage(admin(), media.id)).map(use => use.kind)).toEqual(['entry', 'settings'])

    // Images inside a page's tree are found as well.
    const other = await createEntry(admin(), PAGES, {
      data: { title: 'Home', slug: '', content: { version: 2, nodes: [{ id: 'pic', type: 'element', tag: 'img', attributes: { src: { kind: 'literal', value: { mediaId: media.id } }, alt: { kind: 'literal', value: { nl: 'Kantoor' } } } }] } }
    })
    expect(await getMediaUsage(admin(), media.id)).toContainEqual({ kind: 'entry', collection: PAGES, id: other.id, title: 'Home', in: ['latest'], locations: ['content'] })
  })

  it('moves an unused item to the trash with its files, and deleting it forever removes the row and every file (decision 0008 point 14)', async () => {
    const media = await uploadMedia(admin(), { filename: 'a.jpg', data: await photo(400, 200) })
    const stored = await files()
    expect(stored).toBeGreaterThan(1)
    await deleteMedia(admin(), media.id)
    expect(await files()).toBe(stored)
    await expectCode(getMedia(admin(), media.id), 'NOT_FOUND')
    await expectCode(deleteMedia(admin(), media.id), 'NOT_FOUND')
    await purgeMedia(admin(), media.id)
    expect(await files()).toBe(0)
    await expectCode(purgeMedia(admin(), media.id), 'NOT_FOUND')
    await expectCode(getMedia(admin(), 'not-a-uuid'), 'NOT_FOUND')
  })

  /** `ctx` whose storage runs `meanwhile` once, while the first new file is being stored: what another request did then. */
  const whileStoring = (ctx: ServiceContext, meanwhile: () => Promise<unknown>): ServiceContext => {
    let done = false
    const base = requiredFilesPort(ctx)
    const files: FilesDriver = { ...base, put: async (...args: Parameters<FilesDriver['put']>) => {
      if (!done) {
        done = true
        await meanwhile()
      }
      return base.put(...args)
    } }
    return registerServicePortsFor(Object.create(ctx), { files })
  }

  it('refuses a replace whose item was deleted meanwhile, and keeps none of its files (codebase review F7)', async () => {
    const media = await uploadMedia(admin(), { filename: 'weg.jpg', data: await photo(300, 200) })
    const racing = whileStoring(admin(), () => deleteMedia(admin(), media.id))
    await expectCode(replaceMedia(racing, media.id, { filename: 'nieuw.jpg', data: await photo(400, 200) }), 'NOT_FOUND')
    // Only the files of the item in the trash: none of the new ones.
    expect(await files()).toBe(1 + media.variants.length)
    expect(await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'media.update'))).toEqual([])
  })

  it('refuses a replace whose file another replace changed meanwhile, and leaves the other one standing (codebase review F7)', async () => {
    const media = await uploadMedia(admin(), { filename: 'team.jpg', data: await photo(300, 200) })
    let other!: Awaited<ReturnType<typeof replaceMedia>>
    const racing = whileStoring(admin(), async () => {
      other = await replaceMedia(admin(), media.id, { filename: 'team-b.png', data: await photo(500, 300, 'png') })
    })
    await expectCode(replaceMedia(racing, media.id, { filename: 'team-a.jpg', data: await photo(400, 200) }), 'CONFLICT')
    expect(await getMedia(admin(), media.id)).toMatchObject({ filename: 'team-b.png', storageKey: other.storageKey })
    expect(await files()).toBe(1 + other.variants.length)
  })

  it('remembers the old files of a replace the storage would not delete (codebase review F7)', async () => {
    const media = await uploadMedia(admin(), { filename: 'oud.jpg', data: await photo(300, 200) })
    const storage = requiredFilesPort(admin())
    const flaky = { ...storage, delete: async () => Promise.reject(new Error('storage unreachable')) }
    await replaceMedia(registerServicePortsFor(Object.create(admin()), { files: flaky }), media.id, { filename: 'nieuw.jpg', data: await photo(400, 200) })
    const keys = [media.storageKey, ...media.variants.map(variant => variant.storageKey)]
    expect((await test.owner.select().from(tables.mediaOrphans)).map(row => row.storageKey).sort()).toEqual(keys.sort())
  })

  it('refuses a replace past the storage limit, for what it grows by (decision 0004 point 15)', async () => {
    const media = await uploadMedia(admin(), { filename: 'klein.jpg', data: await photo(40, 40) })
    const noise = new Uint8Array(await sharp(Buffer.from(Array.from({ length: 800 * 800 * 3 }, () => Math.floor(Math.random() * 256))), { raw: { width: 800, height: 800, channels: 3 } }).png().toBuffer())
    setLimits({ storage: 1 })
    try {
      const error = await expectCode(replaceMedia(admin(), media.id, { filename: 'groot.png', data: noise }), 'CONFLICT')
      expect(error).toMatchObject({ key: 'limits.errors.storage' })
      expect(await getMedia(admin(), media.id)).toMatchObject({ filename: 'klein.jpg' })
    } finally {
      setLimits()
    }
  })

  it('crops the half of an image of an odd width, and refuses an animated WebP (codebase review F7)', async () => {
    const odd = await uploadMedia(admin(), { filename: 'smal.jpg', data: await photo(801, 400) })
    const half = await cropMedia(admin(), odd.id, { x: 0.5, y: 0, width: 0.5, height: 1 })
    expect(half.width).toBe(401)

    const frame = (color: string) => sharp({ create: { width: 40, height: 40, channels: 4, background: color } }).png().toBuffer()
    const animated = new Uint8Array(await sharp(await Promise.all(['#f00', '#0f0'].map(frame)), { join: { animated: true } }).webp({ loop: 0 }).toBuffer())
    const moving = await uploadMedia(admin(), { filename: 'beweegt.webp', data: animated })
    await expectCode(cropMedia(admin(), moving.id, { x: 0, y: 0, width: 0.5, height: 0.5 }), 'VALIDATION')
  })

  it('finds public media by ids in any case, and cleans a new name as an upload is (codebase review F7)', async () => {
    const media = await uploadMedia(admin(), { filename: 'foto.jpg', data: await photo(40, 40) })
    expect((await getPublicMedia(admin(), [media.id.toUpperCase()])).map(item => item.id)).toEqual([media.id])
    expect((await updateMedia(admin(), media.id, { filename: 'map/nieuw\n.jpg' })).filename).toBe('nieuw.jpg')
  })

  it('makes a delete wait for a save that is checking its references to the item (codebase review F7)', async () => {
    const media = await uploadMedia(admin(), { filename: 'gebruikt.jpg', data: await photo(40, 40) })
    let deleted = false
    let deleting: Promise<void> | null = null
    await test.db.transaction(async (tx) => {
      // A save's reference check, inside its transaction: the item it found is held until the save commits.
      expect((await mediaBriefsOf({ db: tx }, [media.id])).has(media.id)).toBe(true)
      deleting = deleteMedia(admin(), media.id).then(() => void (deleted = true))
      // Until the delete waits for the item's row (without the hold it would never wait, and this times out).
      await vi.waitFor(async () => expect((await test.owner.execute<{ waiting: number }>(sql`select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`))[0]!.waiting).toBeGreaterThan(0), { timeout: 10_000, interval: 20 })
      expect(deleted).toBe(false)
    })
    await deleting
    expect(deleted).toBe(true)
  })

  it('remembers files the storage would not delete, and deletes them later', async () => {
    const media = await uploadMedia(admin(), { filename: 'weg.jpg', data: await photo(40, 40) })
    const storage = requiredFilesPort(admin())
    let down = true
    const flaky = { ...storage, delete: async (key: string) => (down ? Promise.reject(new Error('storage unreachable')) : storage.delete(key)) }
    const withFlaky = () => registerServicePortsFor(Object.create(admin()), { files: flaky })

    await deleteMedia(withFlaky(), media.id)
    await purgeMedia(withFlaky(), media.id)
    const keys = [media.storageKey, ...media.variants.map(variant => variant.storageKey)]
    expect((await test.owner.select().from(tables.mediaOrphans)).map(row => row.storageKey).sort()).toEqual(keys.sort())
    expect(await storage.exists(media.storageKey)).toBe(true)

    // Still down: counted, kept.
    expect(await deleteOrphanedFiles(withFlaky())).toEqual({ deleted: 0, failed: keys.length })
    down = false
    expect(await deleteOrphanedFiles(withFlaky())).toEqual({ deleted: keys.length, failed: 0 })
    expect(await test.owner.select().from(tables.mediaOrphans)).toEqual([])
    expect(await storage.exists(media.storageKey)).toBe(false)
  })

  it('writes media.file.deleted with the address of each deleted file, when it deletes it, for a CDN purge (decisions 0016 point 11.3, 0014)', async () => {
    const heard: string[] = []
    const deleted = async () => (await test.owner.select({ name: tables.events.name, data: tables.events.data }).from(tables.events))
      .filter(row => row.name === 'media.file.deleted').map(row => (row.data as { url: string }).url)
    const listen = async () => {
      heard.length = 0
      heard.push(...await deleted())
    }
    const gone = await uploadMedia(admin(), { filename: 'weg.jpg', data: await photo(40, 40) })
    const later = await uploadMedia(admin(), { filename: 'later.jpg', data: await photo(40, 40) })
    const urlsOf = (media: typeof gone) => [media.storageKey, ...media.variants.map(variant => variant.storageKey)].map(key => `https://admin.example.com/uploads/${key}`)
    await deleteMedia(admin(), gone.id)
    await listen()
    expect(heard).toEqual([])
    await purgeMedia(admin(), gone.id)
    await listen()
    expect(heard.sort()).toEqual(urlsOf(gone).sort())

    // Files the storage would not delete: written once they are really gone, from the orphans' job.
    await test.owner.delete(tables.events)
    const storage = requiredFilesPort(admin())
    let down = true
    const flaky = { ...storage, delete: async (key: string) => (down ? Promise.reject(new Error('storage unreachable')) : storage.delete(key)) }
    const withFlaky = () => registerServicePortsFor(Object.create(admin()), { files: flaky })
    await deleteMedia(withFlaky(), later.id)
    await purgeMedia(withFlaky(), later.id)
    await listen()
    expect(heard).toEqual([])
    down = false
    await deleteOrphanedFiles(withFlaky())
    await listen()
    expect(heard.sort()).toEqual(urlsOf(later).sort())
  })
})
