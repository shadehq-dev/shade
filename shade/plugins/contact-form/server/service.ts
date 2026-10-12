import { and, count, desc, eq, ilike, or, type SQL } from 'drizzle-orm'
import * as z from 'zod'
import type { ServiceContext } from '../../../platform/context'
import type { Paginated } from '../../../platform/common'
import { notFound, parseInput, validation } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { likePattern, normalizeUuid, pageOf, toIso } from '../../../platform/service-helpers'
import { recordAudit, SYSTEM_ACTOR_ID } from '../../../features/audit/server/audit'
import { getPluginSettings } from '../../../features/plugins/server/plugins'
import { readSiteSettings } from '../../../features/settings/server/settings'
import { tables } from '../../../platform/db'
import { ListSubmissionsQuery, MarkReadInput, SubmitInput, type ContactSubmission } from '../shared/schema'
import { contactFormSubmissions } from './contact-form.sql'
import { notifyNewSubmission, recipientsOf } from './notify'

export interface SubmitMeta {
  ip: string | null
}

/** Submissions faster than this after the form loaded are bots. */
const MIN_FILL_MS = 3000

type Row = typeof contactFormSubmissions.$inferSelect

/** Routes pass the query already parsed (`unreadOnly` a boolean); MCP and tests may pass the raw string. */
const ParsedListQuery = ListSubmissionsQuery.extend({ unreadOnly: z.union([z.boolean(), z.stringbool()]).optional() })

const toSubmission = (row: Row): ContactSubmission => ({
  id: row.id,
  pageId: row.pageId,
  formBlockId: row.formBlockId,
  name: row.name,
  email: row.email,
  message: row.message,
  read: row.read,
  consent: row.consent ?? null,
  createdAt: toIso(row.createdAt)
})

/** The contact form block with this id on a published page, or null (anything else is not trusted). */
async function formOnPage(ctx: ServiceContext, pageId: string, blockId: string): Promise<{ props?: { consentLabel?: string } } | null> {
  const [row] = await ctx.db.select({ content: tables.pagesVersions.content })
    .from(tables.pages)
    .innerJoin(tables.pagesVersions, eq(tables.pages.publishedVersionId, tables.pagesVersions.id))
    .where(eq(tables.pages.id, pageId))
  type Node = { id?: string, type?: string, props?: { consentLabel?: string }, children?: unknown }
  const visit = (nodes: unknown): Node | null => {
    if (!Array.isArray(nodes)) return null
    for (const node of nodes as Node[]) {
      if (node.type === 'contact-form.form' && node.id === blockId) return node
      const inner = visit(node.children)
      if (inner) return inner
    }
    return null
  }
  return visit(row?.content)
}

/**
 * Stores a visitor's submission. **Public**: `ctx.actor` is null, so there is no permission check —
 * the checks below are the protection.
 * - Validate with `SubmitInput`. Honeypot `website` non-empty or `elapsedMs` < 3000 → pretend success
 *   (return without storing; never tell bots they were caught).
 * - Rate limiting is the route's `rateLimit` option (5 per IP per 10 minutes); no counting here.
 * - `pageId`, when given, must be a published page containing a `contact-form.form` block with `formBlockId`
 *   (otherwise store null for both — do not fail the visitor). When that block asks for consent, VALIDATION
 *   without it; the consent text and time are stored with the message.
 * - Store a keyed hash of the IP (`ctx.vault.hash`) only, never the raw IP.
 * - Audit `contact-form.submit` with actor null and `via: 'api'`; no message content in meta (personal data).
 * - After commit: the notification email (errors logged, never surfaced to the visitor).
 */
export async function submit(ctx: ServiceContext, input: SubmitInput, meta: SubmitMeta): Promise<{ ok: true }> {
  const parsed = parseInput(SubmitInput, input)
  if (parsed.website || (parsed.elapsedMs !== undefined && parsed.elapsedMs < MIN_FILL_MS)) return { ok: true }

  const block = parsed.pageId && parsed.formBlockId ? await formOnPage(ctx, parsed.pageId, parsed.formBlockId) : null
  const pageId = block ? parsed.pageId! : null
  // A form that asks for consent gets it, or nothing is stored (known issue 2.8). The text is the visitor's page
  // language's, so it is kept as sent rather than compared with the block's (default-language) label.
  if (block?.props?.consentLabel?.trim() && !parsed.consent) throw validation('Invalid input', [{ path: 'consent', message: 'Consent is required' }])
  const submission = await ctx.db.transaction(async (tx) => {
    const [row] = await tx.insert(contactFormSubmissions).values({
      pageId,
      formBlockId: pageId ? parsed.formBlockId! : null,
      name: parsed.name,
      email: parsed.email,
      message: parsed.message,
      ipHash: meta.ip && ctx.vault ? ctx.vault.hash(meta.ip) : null,
      consent: parsed.consent ? { text: parsed.consent, at: new Date().toISOString() } : null
    }).returning()
    await recordAudit(tx, ctx, { action: 'contact-form.submit', targetType: 'contact-form-submission', targetId: row!.id, summary: 'Received a contact form message' })
    return toSubmission(row!)
  })

  try {
    const [settings, site] = await Promise.all([getPluginSettings(ctx, 'contact-form'), readSiteSettings(ctx.db)])
    await notifyNewSubmission(ctx, recipientsOf(settings), submission, { siteName: site.siteName })
  } catch (error) {
    // The message is stored and in the inbox; a mail problem must not fail the visitor.
    console.error('[contact-form] notification email failed', error)
  }
  return { ok: true }
}

/**
 * Inbox listing, newest first.
 * - Permission: `contact-form.submissions.read`.
 * - `search` matches name, email and message (ILIKE); `unreadOnly`. Paginate.
 */
export async function listSubmissions(ctx: ServiceContext, query: z.input<typeof ParsedListQuery>): Promise<Paginated<ContactSubmission>> {
  assertCan(ctx.actor, 'contact-form.submissions.read')
  const parsed = parseInput(ParsedListQuery, query)
  const conditions: SQL[] = []
  if (parsed.search) {
    const pattern = likePattern(parsed.search)
    conditions.push(or(ilike(contactFormSubmissions.name, pattern), ilike(contactFormSubmissions.email, pattern), ilike(contactFormSubmissions.message, pattern))!)
  }
  if (parsed.unreadOnly) conditions.push(eq(contactFormSubmissions.read, false))
  const where = conditions.length ? and(...conditions) : undefined
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    ctx.db.select().from(contactFormSubmissions).where(where).orderBy(desc(contactFormSubmissions.createdAt)).limit(limit).offset(offset),
    ctx.db.select({ value: count() }).from(contactFormSubmissions).where(where)
  ])
  return { items: rows.map(toSubmission), total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/**
 * Marks a submission read or unread.
 * - Permission: `contact-form.submissions.manage`. NOT_FOUND.
 * - Set `read_by` = actor when marking read, null when unread. Audit `contact-form.submissions.manage`.
 */
export async function markRead(ctx: ServiceContext, id: string, input: MarkReadInput): Promise<ContactSubmission> {
  const actor = ctx.actor
  assertCan(actor, 'contact-form.submissions.manage')
  const { read } = parseInput(MarkReadInput, input)
  const key = normalizeUuid(id)
  return ctx.db.transaction(async (tx) => {
    const [row] = key
      ? await tx.update(contactFormSubmissions)
          .set({ read, readBy: read && actor.id !== SYSTEM_ACTOR_ID ? actor.id : null })
          .where(eq(contactFormSubmissions.id, key))
          .returning()
      : []
    if (!row) throw notFound('Message not found')
    await recordAudit(tx, ctx, { action: 'contact-form.submissions.manage', targetType: 'contact-form-submission', targetId: row.id, summary: read ? 'Marked a message read' : 'Marked a message unread' })
    return toSubmission(row)
  })
}

/** Number of unread submissions, for the sidebar badge. Permission: `contact-form.submissions.read`. */
export async function countUnread(ctx: ServiceContext): Promise<{ count: number }> {
  assertCan(ctx.actor, 'contact-form.submissions.read')
  const [row] = await ctx.db.select({ value: count() }).from(contactFormSubmissions).where(eq(contactFormSubmissions.read, false))
  return { count: row?.value ?? 0 }
}
