import { and, desc, eq, gt, isNotNull, type SQL } from 'drizzle-orm'
import type * as z from 'zod'
import type { Action } from '../../../kernel/actions.ts'
import { teamMemberIdOf } from '../../../kernel/actor.ts'
import { forPlugin, pluginOfContext, type ServiceContext } from '../../../kernel/context.ts'
import { conflict, forbidden, isShadeError, notFound, parseInput, unauthorized, validation, INVALID_INPUT } from '../../../kernel/errors.ts'
import { isPluginOn } from '../../../kernel/plugins/switch.ts'
import { assertCan, can } from '../../../kernel/permissions.ts'
import type { CorePreviewClaims, PreviewTokens } from '../../../kernel/ports.ts'
import { normalizeUuid } from '../../../kernel/service-helpers.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { createPreviewToken } from '../../preview/server/index.ts'
import type { PublishedEntry } from '../../entries/shared/index.ts'
import { getEntry, previewEntryVersion, resolveModel } from '../../entries/server/index.ts'
import { readLanguages } from '../../settings/server/index.ts'
import { readingActorOf, teamMemberNames } from '../../team/server/index.ts'
import { ContentPreviewQuery, CreateEntryPreviewInput, CreateSetPreviewInput, type ContentPreview, type CreatePreviewInput, type PreviewFrontend, type PreviewLinkResult, type PreviewShare } from '../shared/previews.ts'
import { frontends as frontendsTable } from './frontends.sql.ts'
import { isCoreOwner, previewSetsOf, registerPreviewSets, type PreviewSet } from './preview-sets.ts'
import { previewShares } from './previews.sql.ts'
import { getRelease } from './releases.ts'

/*
 * Core previews of collection entries and version sets (C14, built in T1, 16 November 2026; decisions 0013 point 14 and
 * 0017 point 3; sets E4 point 4). A team member makes a link to a frontend's preview route (`<origin><previewPath>?token=…`)
 * that shows an entry's version, a draft too, or a whole set (a release: core's own, `core:releases`, until the
 * editorial plugin gives them), in the content API's published shapes (`GET /api/v1/content/preview`). A set is read
 * from its owner (`preview-sets.ts`: a plugin's `previewSets`) at every read, as the link's maker.
 * - The token is core's own (`PreviewTokens.signCore`): what it shows, the frontend, the language, its maker, its expiry.
 * - A plain link lives 10 minutes and keeps no row. A share link lives 1 hour to 7 days, is kept in `preview_shares`
 *   (never its token), listed per entry and set, and can be revoked.
 * - Every read checks again, as the maker and at that moment, that they may read what it shows: a member switched off,
 *   or one whose role lost the collection, opens nothing. So does a revoked share.
 * - Making a link and revoking a share are audited (`content.preview`, `content.preview.revoke`); the token never is,
 *   nor logged anywhere (the API logs routes, never query strings).
 */

/** A plain preview link lives 10 minutes. */
export const PREVIEW_LINK_MINUTES = 10

const readAction = (collection: string) => `collections.${collection}.read` as Action

/** Core's releases, as a version set (E4 point 4: until the editorial plugin gives them). */
const RELEASES = 'core:releases'
registerPreviewSets(RELEASES, async (ctx, subject) => {
  const release = await getRelease(ctx, subject).catch((error: unknown) => {
    if (isShadeError(error) && error.code === 'NOT_FOUND') return null
    throw error
  })
  if (!release || release.status !== 'open') return null
  return { name: release.name, items: release.items.map(item => ({ collection: item.collection, id: item.entryId, action: item.action, versionId: item.versionId })) }
})
const updateAction = (collection: string) => `collections.${collection}.update` as Action

const previewsOf = (ctx: ServiceContext): PreviewTokens => {
  if (!ctx.previews) throw new Error('This context has no preview tokens (the API gives every request one)')
  return ctx.previews
}

/** The team member making a link: an admin or an editor, signed in (no token, plugin or program). */
function makerOf(ctx: ServiceContext): string {
  assertCan(ctx.actor, 'content.read')
  const id = teamMemberIdOf(ctx)
  const actor = ctx.actor
  if (!id || !actor || (actor.role !== 'admin' && actor.role !== 'editor') || actor.token) throw forbidden()
  return id
}

/** The frontends with a preview route, for the Preview button. Permission `content.read`. */
export async function previewFrontends(ctx: ServiceContext): Promise<PreviewFrontend[]> {
  assertCan(ctx.actor, 'content.read')
  const rows = await ctx.db.select({ id: frontendsTable.id, name: frontendsTable.name }).from(frontendsTable)
    .where(isNotNull(frontendsTable.previewPath)).orderBy(frontendsTable.name)
  return rows
}

/** The frontend a link goes to: the one named, else the only one with a preview route. */
async function frontendFor(ctx: ServiceContext, id: string | undefined): Promise<{ id: string, origin: string, previewPath: string }> {
  const rows = await ctx.db.select({ id: frontendsTable.id, origin: frontendsTable.origin, previewPath: frontendsTable.previewPath }).from(frontendsTable)
    .where(isNotNull(frontendsTable.previewPath))
  const chosen = id ? rows.find(row => row.id === normalizeUuid(id)) : rows.length === 1 ? rows[0] : undefined
  if (!rows.length) throw conflict({ key: 'publishing.errors.noPreviewFrontend' }, 'No frontend has a preview route: add one under Settings, Other frontends')
  if (!chosen) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'frontendId', message: 'Choose a frontend with a preview route', key: 'publishing.errors.choosePreviewFrontend' }])
  return { id: chosen.id, origin: chosen.origin, previewPath: chosen.previewPath! }
}

/** The language to preview: one of the site's, a hidden one too; undefined for the default. */
async function previewLocale(ctx: ServiceContext, locale: string | undefined): Promise<string | undefined> {
  if (!locale) return undefined
  const languages = await readLanguages(ctx.db)
  if (locale === languages.default) return undefined
  if (!languages.others.some(other => other.code === locale)) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'locale', message: `"${locale}" is not one of the site's languages` }])
  return locale
}

/** Signs the link, keeping a share's row first; audited. */
async function issue(
  ctx: ServiceContext,
  claims: Omit<CorePreviewClaims, 'share'>,
  input: z.infer<typeof CreatePreviewInput>,
  frontend: { origin: string, previewPath: string },
  audit: { targetType: string, targetId: string, what: string },
  now: Date
): Promise<PreviewLinkResult> {
  const share = input.shareHours !== undefined
  const expiresAt = new Date(now.getTime() + (share ? input.shareHours! * 3_600_000 : PREVIEW_LINK_MINUTES * 60_000))
  const signed = await ctx.db.transaction(async (tx) => {
    let shareId: string | undefined
    if (share) {
      const target = claims.target
      const [row] = await tx.insert(previewShares).values({
        ...(target.kind === 'entry' ? { collection: target.collection, entryId: target.entryId, versionId: target.versionId } : { plugin: target.plugin, subject: target.subject }),
        frontendId: claims.frontend,
        locale: claims.locale ?? null,
        createdBy: claims.by,
        createdAt: now,
        expiresAt
      }).returning({ id: previewShares.id })
      shareId = row!.id
    }
    const result = previewsOf(ctx).signCore({ ...claims, ...(shareId ? { share: shareId } : {}) }, expiresAt, now)
    await recordAudit(tx, ctx, {
      action: 'content.preview',
      targetType: audit.targetType,
      targetId: audit.targetId,
      summary: share ? `Shared a preview of ${audit.what} for ${input.shareHours} hours` : `Previewed ${audit.what}`,
      meta: { ...claims.target, frontend: claims.frontend, locale: claims.locale ?? null, expiresAt: expiresAt.toISOString(), share: shareId ?? null }
    })
    return { ...result, share: shareId ?? null }
  })
  return {
    url: `${frontend.origin}${frontend.previewPath}?token=${encodeURIComponent(signed.token)}`,
    token: signed.token,
    expiresAt: signed.expiresAt.toISOString(),
    share: signed.share
  }
}

/**
 * A preview link of an entry's version (its latest without `versionId`) on a frontend with a preview route.
 * - Permission: `content.read` and the collection's read action; a signed-in admin or editor only.
 * - VALIDATION for a collection without a public API or without drafts; CONFLICT before the entry has a version, or
 *   with no frontend that previews. NOT_FOUND for a version of another entry.
 * - `shareHours`: a share link (1 to 168 hours), kept and revocable; else 10 minutes. Audit `content.preview`.
 */
export async function createEntryPreview(ctx: ServiceContext, slug: string, id: string, input: z.input<typeof CreateEntryPreviewInput>, now = new Date()): Promise<PreviewLinkResult> {
  const by = makerOf(ctx)
  const parsed = parseInput(CreateEntryPreviewInput, input)
  const entry = await getEntry(ctx, slug, id)
  const model = resolveModel(slug)
  if (!model.config.publicApi || !model.versions) {
    throw validation({ key: 'publishing.errors.notPreviewable' }, 'Only entries of a collection with a public API and drafts can be previewed')
  }
  const versionId = parsed.versionId ?? entry.meta.latestVersionId
  if (!versionId) throw conflict({ key: 'publishing.errors.saveFirst' }, 'Save the page or entry first')
  // The version must be this entry's, and readable as the maker reads it.
  await previewEntryVersion(ctx, slug, entry.id, versionId)
  const locale = await previewLocale(ctx, parsed.locale)
  const frontend = await frontendFor(ctx, parsed.frontendId)
  return issue(ctx, {
    v: 1,
    target: { kind: 'entry', collection: slug, entryId: entry.id, versionId },
    frontend: frontend.id,
    ...(locale ? { locale } : {}),
    by
  }, parsed, frontend, { targetType: slug, targetId: entry.id, what: `${model.config.labels.singular} ${entry.id}` }, now)
}

/** The set an owner gives for `subject`, read in its context: a plugin's own, or core's as it is. */
async function readSet(ctx: ServiceContext, owner: string, subject: string): Promise<PreviewSet | null> {
  const sets = previewSetsOf(owner)
  if (!sets || (!isCoreOwner(owner) && !isPluginOn(owner))) return null
  return sets(isCoreOwner(owner) ? ctx : forPlugin(ctx, owner), subject)
}

/** A version set's link, its owner's set read first as the maker (every item's collection readable). */
async function issueSet(ctx: ServiceContext, owner: string, input: z.input<typeof CreateSetPreviewInput>, audit: (set: PreviewSet) => { targetType: string, targetId: string, what: string }, now: Date): Promise<PreviewLinkResult> {
  const by = makerOf(ctx)
  const parsed = parseInput(CreateSetPreviewInput, input)
  if (!previewSetsOf(owner)) throw validation({ key: 'publishing.errors.noPreviewSets' }, 'This plugin gives no version sets to preview')
  const set = await readSet(ctx, owner, parsed.subject)
  if (!set) throw notFound({ key: 'publishing.errors.previewSetGone' }, 'There is nothing to preview: it is gone')
  for (const item of set.items) assertCan(ctx.actor, readAction(item.collection))
  const locale = await previewLocale(ctx, parsed.locale)
  const frontend = await frontendFor(ctx, parsed.frontendId)
  return issue(ctx, {
    v: 1,
    target: { kind: 'set', plugin: owner, subject: parsed.subject },
    frontend: frontend.id,
    ...(locale ? { locale } : {}),
    by
  }, parsed, frontend, audit(set), now)
}

/**
 * A preview link of an open release: its items as it would publish them (a version set of core's, E4 point 4).
 * Permission `releases.read` and every item's collection's read action; a signed-in admin or editor only. CONFLICT for
 * a release already published. Otherwise as `createEntryPreview`.
 */
export async function createReleasePreview(ctx: ServiceContext, releaseId: string, input: z.input<typeof CreatePreviewInput>, now = new Date()): Promise<PreviewLinkResult> {
  makerOf(ctx)
  const release = await getRelease(ctx, releaseId)
  if (release.status !== 'open') throw conflict({ key: 'publishing.errors.releasePublished' }, 'This release is published already')
  return issueSet(ctx, RELEASES, { ...input, subject: release.id }, () => ({ targetType: 'release', targetId: release.id, what: `the release ${release.name}` }), now)
}

/**
 * A preview link of one of the plugin's version sets (`@shadestack/plugin-sdk/server`, E4 point 4; experimental): the
 * set its `previewSets` gives for `subject`, as it would be published, on a frontend with a preview route. The plugin
 * is the context's; it checks its own read action first.
 * - Permission: `content.read` and every item's collection's read action; a signed-in admin or editor only. VALIDATION
 *   for a plugin without `previewSets`; NOT_FOUND when it gives no set for `subject`.
 * - Every read asks the plugin again, as the maker: a set that is gone (null), or a maker who may no longer read it,
 *   shows nothing.
 * - `shareHours`: a share link (1 to 168 hours), kept and revocable (`listSetPreviewShares`, `revokePreviewShare`);
 *   else 10 minutes. Audit `content.preview`.
 */
export async function createSetPreview(ctx: ServiceContext, input: z.input<typeof CreateSetPreviewInput>, now = new Date()): Promise<PreviewLinkResult> {
  assertCan(ctx.actor, 'content.read')
  const plugin = pluginOfContext(ctx)
  if (!plugin) throw forbidden()
  return issueSet(ctx, plugin, input, set => ({ targetType: plugin, targetId: input.subject, what: `${set.name} (${plugin})` }), now)
}

/** What a share list is of: an entry, or a release. */
export type PreviewShareTarget = { collection: string, entryId: string } | { releaseId: string }

/**
 * The share links of an entry or a release that have not expired, newest first (revoked ones too, marked): the latest
 * `limit` (100). Permission: the entry's read action, or `releases.read`.
 */
export async function listPreviewShares(ctx: ServiceContext, target: PreviewShareTarget, now = new Date(), limit = 100): Promise<PreviewShare[]> {
  if ('releaseId' in target) {
    assertCan(ctx.actor, 'releases.read')
    const key = normalizeUuid(target.releaseId)
    return key ? sharesWhere(ctx, and(eq(previewShares.plugin, RELEASES), eq(previewShares.subject, key)), now, limit) : []
  }
  const entry = await getEntry(ctx, target.collection, target.entryId)
  return sharesWhere(ctx, and(eq(previewShares.collection, target.collection), eq(previewShares.entryId, entry.id)), now, limit)
}

/**
 * The share links of one of the plugin's version sets that have not expired, newest first (revoked ones too, marked):
 * the latest `limit` (100). `@shadestack/plugin-sdk/server`, E4 point 4; experimental. The plugin is the context's; it
 * checks its own read action first. Permission: `content.read`.
 */
export async function listSetPreviewShares(ctx: ServiceContext, subject: string, now = new Date(), limit = 100): Promise<PreviewShare[]> {
  assertCan(ctx.actor, 'content.read')
  const plugin = pluginOfContext(ctx)
  if (!plugin) throw forbidden()
  return sharesWhere(ctx, and(eq(previewShares.plugin, plugin), eq(previewShares.subject, subject)), now, limit)
}

async function sharesWhere(ctx: ServiceContext, where: SQL | undefined, now: Date, limit: number): Promise<PreviewShare[]> {
  const rows = await ctx.db.select({ share: previewShares, frontend: frontendsTable.name }).from(previewShares)
    .innerJoin(frontendsTable, eq(frontendsTable.id, previewShares.frontendId))
    .where(and(where, gt(previewShares.expiresAt, now)))
    .orderBy(desc(previewShares.createdAt), desc(previewShares.id))
    .limit(limit)
  const names = await teamMemberNames(ctx.db, rows.map(row => row.share.createdBy))
  return rows.map(({ share, frontend }) => ({
    id: share.id,
    frontend,
    locale: share.locale,
    versionId: share.versionId,
    createdBy: names.get(share.createdBy) ?? null,
    createdAt: share.createdAt.toISOString(),
    expiresAt: share.expiresAt.toISOString(),
    revokedAt: share.revokedAt?.toISOString() ?? null
  }))
}

/**
 * Revokes a share link: it opens nothing from now on. Its maker may, and whoever may change what it shows: the
 * collection's update action for an entry's, `releases.manage` for a release's, and for a plugin's set the plugin, in
 * its own context, which checks its own manage action first (`@shadestack/plugin-sdk/server`, experimental). NOT_FOUND;
 * a revoked share stays revoked. Audit `content.preview.revoke`.
 */
export async function revokePreviewShare(ctx: ServiceContext, id: string, now = new Date()): Promise<void> {
  assertCan(ctx.actor, 'content.read')
  const key = normalizeUuid(id)
  const [share] = key ? await ctx.db.select().from(previewShares).where(eq(previewShares.id, key)) : []
  if (!share) throw notFound({ key: 'publishing.errors.previewShareNotFound' }, 'Share link not found')
  const own = teamMemberIdOf(ctx) === share.createdBy
  if (!own) {
    if (share.plugin === RELEASES) assertCan(ctx.actor, 'releases.manage')
    else if (share.plugin) {
      if (pluginOfContext(ctx) !== share.plugin) throw forbidden()
    } else assertCan(ctx.actor, updateAction(share.collection!))
  }
  if (share.revokedAt) return
  await ctx.db.transaction(async (tx) => {
    await tx.update(previewShares).set({ revokedAt: now, revokedBy: teamMemberIdOf(ctx) }).where(eq(previewShares.id, share.id))
    await recordAudit(tx, ctx, {
      action: 'content.preview.revoke',
      targetType: share.plugin === RELEASES ? 'release' : share.plugin ?? share.collection!,
      targetId: share.subject ?? share.entryId!,
      summary: 'Revoked a preview share link',
      meta: { share: share.id }
    })
  })
}

/** The same as `token expired`: the reader learns no more than that the link opens nothing now. */
const expired = () => unauthorized({ key: 'publishing.errors.previewExpired' }, 'This preview link has expired. Open the preview again from the admin.')

/** Runs a read as the maker; their losing the right to read it is an expired link, never a reason told. */
async function asMaker<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read()
  } catch (error) {
    if (isShadeError(error) && (error.code === 'FORBIDDEN' || error.code === 'UNAUTHORIZED')) throw expired()
    throw error
  }
}

/**
 * What a preview token shows (`GET /api/v1/content/preview?token=…`, behind a read token like the rest of the content
 * API): an entry's version, or a version set's items as it would publish them (`removed`: what it unpublishes), in
 * the published shapes. UNAUTHORIZED (the expiry message) for a token that is forged, expired or a plugin's, a revoked
 * share, a frontend no longer listed, a maker who may no longer read it (switched off, or their role changed), and a
 * set that is gone (its owner answers null, or is off); NOT_FOUND when an entry it shows is gone. A set's items in
 * collections without a public API are left out.
 */
export async function readContentPreview(ctx: ServiceContext, query: z.input<typeof ContentPreviewQuery>, now = new Date()): Promise<ContentPreview> {
  assertCan(ctx.actor, 'content.read')
  const { token } = parseInput(ContentPreviewQuery, query)
  const claims = previewsOf(ctx).verifyCore(token, now)
  if (!claims) throw expired()
  const [frontend] = await ctx.db.select({ id: frontendsTable.id }).from(frontendsTable)
    .where(and(eq(frontendsTable.id, claims.frontend), isNotNull(frontendsTable.previewPath)))
  if (!frontend) throw expired()
  if (claims.share) {
    const [share] = await ctx.db.select({ revokedAt: previewShares.revokedAt }).from(previewShares)
      .where(and(eq(previewShares.id, claims.share), gt(previewShares.expiresAt, now)))
    if (!share || share.revokedAt) throw expired()
  }
  const maker = await readingActorOf(ctx.db, claims.by)
  if (!maker) throw expired()
  // The reader's context, as the maker: its getters (files, mail…) stay lazy.
  const asThem = Object.create(ctx, { actor: { value: maker } }) as ServiceContext
  const locale = claims.locale ?? null
  const target = claims.target
  if (target.kind === 'entry') {
    const entry = await asMaker(() => previewEntryVersion(asThem, target.collection, target.entryId, target.versionId, claims.locale))
    return { kind: 'entry', locale, entry }
  }
  const set = await asMaker(() => readSet(asThem, target.plugin, target.subject))
  if (!set) throw expired()
  const entries: PublishedEntry[] = []
  const removed: { collection: string, id: string }[] = []
  for (const item of set.items) {
    if (!can(maker, readAction(item.collection))) throw expired()
    const model = resolveModel(item.collection)
    if (!model.config.publicApi) continue
    if (item.action === 'unpublish') {
      removed.push({ collection: item.collection, id: item.id })
      continue
    }
    const versionId = item.versionId ?? (await asMaker(() => getEntry(asThem, item.collection, item.id))).meta.latestVersionId
    if (!versionId) continue
    entries.push(await asMaker(() => previewEntryVersion(asThem, item.collection, item.id, versionId, claims.locale)))
  }
  return { kind: 'set', locale, name: set.name, entries, removed }
}

/**
 * A preview link of a plugin's own record (C14; `@shadestack/plugin-sdk/server`, experimental until a second plugin
 * uses it): the plugin's own token (`createPreviewToken`: `subject` and `versionId` in the plugin's terms, 10 minutes,
 * read back only by that plugin with `readPreviewToken`) at a frontend's preview route, `<origin><previewPath>?token=…`,
 * so a plugin needs no address setting of its own. The frontend's preview route then asks the plugin's read model.
 * Permission: `content.read`; the plugin checks its record's own read action first. CONFLICT with no frontend that
 * previews.
 */
export async function previewLinkFor(ctx: ServiceContext, input: { subject: string, versionId: string, locale?: string, frontendId?: string }): Promise<{ url: string, token: string, expiresAt: string }> {
  if (!ctx.actor) throw unauthorized()
  assertCan(ctx.actor, 'content.read')
  const frontend = await frontendFor(ctx, input.frontendId)
  const { token, expiresAt } = createPreviewToken(ctx, { subject: input.subject, versionId: input.versionId, ...(input.locale ? { locale: input.locale } : {}) })
  return { url: `${frontend.origin}${frontend.previewPath}?token=${encodeURIComponent(token)}`, token, expiresAt: expiresAt.toISOString() }
}
