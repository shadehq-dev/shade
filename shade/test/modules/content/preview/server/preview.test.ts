import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { forModule, type ServiceContext } from '../../../../../kernel/context.ts'
import { setCustomRoles } from '../../../../../modules/team/team/shared/roles.ts'
import { log } from '../../../../../kernel/log.ts'
import { trace } from '../../../../../kernel/trace.ts'
import { createPreviewToken, createPreviewTokens, PREVIEW_TOKEN_TTL_SECONDS, PUBLISHED_ONLY, readPreviewToken, signCorePreviewToken, signPreviewToken, verifyCorePreviewToken, verifyPreviewToken } from '../../../../../modules/content/preview/server/preview.ts'
import { runAsReader } from '../../../../../modules/delivery/content-delivery/server/read-api.ts'
import { asTestContext } from '../../../../../test/testing/context.ts'

const SECRET = 'a-preview-secret-that-is-long-enough'
const PAGE = '0b5f6f5e-3c1a-4c7a-9a1e-2d4b8f1c0a11'
const VERSION = '1c6f7f6e-4d2b-4d8b-8b2f-3e5c9f2d1b22'

describe('preview tokens', () => {
  const now = new Date('2026-10-09T12:00:00Z')

  it('round-trips until they expire', () => {
    const { token, expiresAt } = signPreviewToken(SECRET, { plugin: 'pages-probe', subject: PAGE, versionId: VERSION, locale: 'en' }, now)
    expect(expiresAt.getTime() - now.getTime()).toBe(PREVIEW_TOKEN_TTL_SECONDS * 1000)
    expect(verifyPreviewToken(SECRET, token, now)).toMatchObject({ plugin: 'pages-probe', subject: PAGE, versionId: VERSION, locale: 'en' })
    expect(verifyPreviewToken(SECRET, token, expiresAt)).toBeNull()
  })

  it('refuses tampered, foreign and malformed tokens without throwing', () => {
    const { token } = signPreviewToken(SECRET, { plugin: 'pages-probe', subject: PAGE, versionId: VERSION }, now)
    const [body, signature] = token.split('.')
    const forged = Buffer.from(JSON.stringify({ plugin: 'other', subject: PAGE, versionId: VERSION, exp: 9999999999 })).toString('base64url')
    expect(verifyPreviewToken(SECRET, `${forged}.${signature}`, now)).toBeNull()
    expect(verifyPreviewToken(`${SECRET}!`, token, now)).toBeNull()
    expect(verifyPreviewToken(SECRET, `${body}`, now)).toBeNull()
    expect(verifyPreviewToken(SECRET, 'not a token', now)).toBeNull()
    expect(() => signPreviewToken('short', { plugin: 'pages-probe', subject: PAGE, versionId: VERSION })).toThrow()
  })

  it('reads a token signed with a previous secret while APP_SECRET is rotated, and signs only with the current one (decision 0007 point 12)', () => {
    const OLD = `${SECRET}-before`
    const { token } = createPreviewTokens(OLD).sign({ plugin: 'pages-probe', subject: PAGE, versionId: VERSION }, now)
    const rotated = createPreviewTokens(SECRET, [OLD])
    expect(rotated.verify(token, now)).toMatchObject({ plugin: 'pages-probe', subject: PAGE })
    expect(createPreviewTokens(SECRET).verify(token, now)).toBeNull()
    const fresh = rotated.sign({ plugin: 'pages-probe', subject: PAGE, versionId: VERSION }, now).token
    expect(createPreviewTokens(OLD).verify(fresh, now)).toBeNull()
    expect(createPreviewTokens(SECRET).verify(fresh, now)).not.toBeNull()
    expect(() => createPreviewTokens(SECRET, ['short'])).toThrow()
  })

  it('signs with a key of their own derived from the secret, never with the secret as is (security review S12)', () => {
    const { token } = signPreviewToken(SECRET, { plugin: 'pages-probe', subject: PAGE, versionId: VERSION }, now)
    const [body, signature] = token.split('.')
    expect(signature).not.toBe(createHmac('sha256', SECRET).update(body!).digest('base64url'))
    // A token signed with the secret itself is not one.
    expect(verifyPreviewToken(SECRET, `${body}.${createHmac('sha256', SECRET).update(body!).digest('base64url')}`, now)).toBeNull()
  })

  // Decision 0012, threat model: preview tokens used by another module.
  it('gives a token back only to the plugin that issued it, and only to code SHADE called as that plugin', () => {
    const base = asTestContext({ db: {} as never, actor: { id: VERSION, role: 'editor', name: 'Editor' }, via: 'admin', files: {} as never, rebuild: { request: () => {}, flush: async () => {} }, log, trace, previews: createPreviewTokens(SECRET) })
    const pages = forModule(base, 'pages-probe')
    const other = forModule(base, 'other-probe')
    const { token } = createPreviewToken(pages, { subject: PAGE, versionId: VERSION, locale: 'en' })
    expect(readPreviewToken(pages, token)).toEqual({ plugin: 'pages-probe', subject: PAGE, versionId: VERSION, locale: 'en' })
    // Another module can't open it, nor make one in the first module's name.
    expect(readPreviewToken(other, token)).toBeNull()
    expect(readPreviewToken(pages, createPreviewToken(other, { subject: PAGE, versionId: VERSION }).token)).toBeNull()
    // A context SHADE did not make for a module (core's own, or a copy with `plugin` set by hand) issues nothing.
    expect(() => createPreviewToken(base, { subject: PAGE, versionId: VERSION })).toThrow(/plugin/)
    expect(() => createPreviewToken({ ...base, plugin: 'pages-probe' }, { subject: PAGE, versionId: VERSION })).toThrow(/plugin/)
    // Without anyone signed in there is no preview to show.
    expect(() => createPreviewToken(forModule({ ...base, actor: null }, 'pages-probe'), { subject: PAGE, versionId: VERSION })).toThrow()
    // A role without content.read gets no token either (codebase review F4).
    setCustomRoles([{ key: 'media-only', actions: ['media.read'] }])
    try {
      expect(() => createPreviewToken(forModule({ ...base, actor: { id: VERSION, role: 'editor', customRole: 'media-only', name: 'Media' } }, 'pages-probe'), { subject: PAGE, versionId: VERSION }))
        .toThrow(expect.objectContaining({ code: 'FORBIDDEN' }))
    } finally {
      setCustomRoles([])
    }
  })

  it('opens no draft for a reader of published content only, even with a valid token of the issuer', async () => {
    const base = asTestContext({ db: {} as never, actor: { id: VERSION, role: 'editor', name: 'Editor' }, via: 'admin', files: {} as never, rebuild: { request: () => {}, flush: async () => {} }, log, trace, previews: createPreviewTokens(SECRET) })
    const pages = forModule(base, 'pages-probe')
    const { token } = createPreviewToken(pages, { subject: PAGE, versionId: VERSION })
    const publishedOnly = Object.create(pages, { [PUBLISHED_ONLY]: { value: true } }) as ServiceContext
    expect(readPreviewToken(pages, token)).not.toBeNull()
    expect(readPreviewToken(publishedOnly, token)).toBeNull()
    // The read API marks the reader it hands a read model when asked to (an untrusted module's content capability).
    const tx = { execute: async () => {} }
    const db = { transaction: async (run: (t: unknown) => Promise<unknown>) => run(tx) }
    const ctx = Object.create(base, { db: { value: db, enumerable: true }, actor: { value: { id: 'ai', role: 'ai', name: 'AI' }, enumerable: true } }) as unknown as ServiceContext
    const seen = (options?: { publishedOnly?: boolean }) => runAsReader(ctx, 'pages-probe', async reader => readPreviewToken(reader, token), options)
    expect(await seen({ publishedOnly: true })).toBeNull()
  })
})

describe('core preview tokens (C14)', () => {
  const claims = { v: 1 as const, target: { kind: 'entry' as const, collection: 'articles', entryId: PAGE, versionId: VERSION }, frontend: PAGE, by: VERSION }
  const now = new Date('2026-11-16T12:00:00Z')

  it('round-trip until they expire, up to 7 days, and never cross with plugin tokens', () => {
    const { token, expiresAt } = signCorePreviewToken(SECRET, claims, new Date(now.getTime() + 7 * 24 * 3_600_000), now)
    expect(verifyCorePreviewToken(SECRET, token, now)).toMatchObject({ ...claims, exp: expiresAt.getTime() / 1000 })
    expect(verifyCorePreviewToken(SECRET, token, expiresAt)).toBeNull()
    expect(() => signCorePreviewToken(SECRET, claims, new Date(now.getTime() + 7 * 24 * 3_600_000 + 1000), now)).toThrow('up to 7 days')
    // Each kind is signed with a key of its own: one is never read as the other.
    expect(verifyPreviewToken(SECRET, token, now)).toBeNull()
    const plugin = signPreviewToken(SECRET, { plugin: 'website', subject: PAGE, versionId: VERSION }, now).token
    expect(verifyCorePreviewToken(SECRET, plugin, now)).toBeNull()
    // The port reads a core token signed with the previous secret while it is rotated.
    const old = signCorePreviewToken(`${SECRET}-old`, claims, new Date(now.getTime() + 60_000), now).token
    expect(createPreviewTokens(SECRET, [`${SECRET}-old`]).verifyCore(old, now)).toMatchObject({ target: claims.target })
    expect(createPreviewTokens(SECRET).verifyCore(old, now)).toBeNull()
  })
})
