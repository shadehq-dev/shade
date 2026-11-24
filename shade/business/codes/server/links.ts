import type { ServiceContext } from '../../../kernel/context.ts'
import { asPlugin, pluginOfContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { parseInput } from '../../../kernel/errors.ts'
import { isPluginOn } from '../../../kernel/plugins/switch.ts'
import { createRegistry } from '../../../kernel/registry.ts'
import { readSiteSettings } from '../../../features/settings/server/index.ts'
import { IssueCodeInput, LinkInput, LinkView, RedeemLinkInput } from '../shared/codes.ts'
import { issueToken, peekToken, redeemToken } from './codes.ts'

/*
 * Signed links (decision 0055 point 7.8), served by SHADE for every owner. The owner of a purpose (a plugin's manifest
 * part `links`, or a core part) says what a link shows and does, as data (`LinkView`); SHADE checks the token and
 * serves the answer on the account API, both as its own page (`landing.ts`) and as JSON for a frontend that shows the link
 * on a page of its own (`/api/v1/account/links/peek` and `/redeem`; `@shadestack/client`'s `peekLink` and `redeemLink`).
 * Where a link lands is the frontend's page when one declares a links path (content delivery's frontends), else SHADE's page.
 */

/** What an owner says about one purpose's links. */
export interface LinkPurpose {
  /** What a link shows, without using it; `left`: how many uses it has left (0: used up). */
  view: (ctx: ServiceContext, link: { subject: string, left: number }) => Promise<LinkView>
  /**
   * The person pressed the button (with `choice` when the view asked for one). The owner checks what it needs, then
   * calls `use` in the transaction of its change: false means the link was used meanwhile, and nothing should change.
   * Answers what the link shows afterwards.
   */
  redeem: (ctx: ServiceContext, link: { subject: string, left: number, choice?: string, use: (ctx: ServiceContext) => Promise<boolean> }) => Promise<LinkView>
}

const purposes = new Map<string, LinkPurpose>()
const keyOf = (owner: string, purpose: string) => `${owner}/${purpose}`

/** Adds the purposes of an owner (a plugin, through its manifest; or `core`). */
export function registerLinkPurpose(owner: string, purpose: string, handler: LinkPurpose): void {
  purposes.set(keyOf(owner, purpose), handler)
}

/** Forgets every purpose of `owner` (the plugin loader's reset). */
export function unregisterLinkPurposes(owner: string): void {
  for (const key of [...purposes.keys()]) if (key.startsWith(`${owner}/`)) purposes.delete(key)
}

/** Whether `owner` declared `purpose`. */
export const hasLinkPurpose = (owner: string, purpose: string) => purposes.has(keyOf(owner, purpose))

/**
 * Where links land: a frontend's page of its own (content delivery's frontends register the address of the one that
 * declares a links path), or null for SHADE's page.
 */
export type LinkLanding = (db: DbOrTx) => Promise<string | null>
const landings = createRegistry<LinkLanding>('link landing', 'refuse')

export function registerLinkLanding(name: string, landing: LinkLanding): void {
  landings.register(name, landing)
}

/**
 * The address a link's token goes in: `<page>?owner=…&purpose=…&token=…`, on the frontend's links page when there is
 * one, else on SHADE's own page on the account API. Null without the API's address.
 */
export async function linkUrl(ctx: ServiceContext, link: { owner: string, purpose: string, token: string }): Promise<string | null> {
  let page: string | null = null
  for (const landing of landings.values()) {
    page = await landing(ctx.db)
    if (page) break
  }
  if (!page) {
    const base = ctx.accountUrl ?? ctx.apiUrl
    if (!base) return null
    page = `${base.replace(/\/+$/, '')}/api/v1/account/links`
  }
  const url = new URL(page)
  url.searchParams.set('owner', link.owner)
  url.searchParams.set('purpose', link.purpose)
  url.searchParams.set('token', link.token)
  return url.toString()
}

/**
 * A signed link for one of the owner's declared purposes: its token, kept only as a keyed hash, and the address to put
 * in a mail (null without the API's address). Throws for a purpose the owner did not declare.
 */
export async function issueLink(ctx: ServiceContext, input: IssueCodeInput, now = new Date()): Promise<{ token: string, url: string | null }> {
  const { purpose } = parseInput(IssueCodeInput, input)
  const owner = pluginOfContext(ctx) ?? 'core'
  if (!hasLinkPurpose(owner, purpose)) throw new Error(`No link purpose "${purpose}" of ${owner}: declare it in the manifest part \`links\``)
  const token = await issueToken(ctx, input, now)
  return { token, url: await linkUrl(ctx, { owner, purpose, token }) }
}

const INVALID_WORDS: Record<'nl' | 'en', { title: string, text: string }> = {
  nl: { title: 'Deze link werkt niet', text: 'De link is verlopen of klopt niet. Gebruik de link uit je laatste e-mail, of antwoord op die e-mail.' },
  en: { title: 'This link does not work', text: 'The link has run out or is not right. Use the link in your latest email, or reply to that email.' }
}

/** The answer for a link that does not work, the same for every reason, in the site's language. */
export async function invalidView(ctx: ServiceContext): Promise<LinkView> {
  const language = (await readSiteSettings(ctx.db)).languages.default
  const words = INVALID_WORDS[language.startsWith('nl') ? 'nl' : 'en']
  return { status: 'invalid', language, title: words.title, text: [words.text] }
}

/** The owner's purpose, its context and what the token opens; null when any of it does not work. */
async function opened(ctx: ServiceContext, link: { owner: string, purpose: string, token: string }, now: Date) {
  const handler = purposes.get(keyOf(link.owner, link.purpose))
  if (!handler || (link.owner !== 'core' && !isPluginOn(link.owner))) return null
  const owned = link.owner === 'core' ? ctx : asPlugin(ctx, link.owner)
  const found = await peekToken(owned, { purpose: link.purpose, secret: link.token }, now)
  return found ? { handler, owned, found } : null
}

/**
 * What a link shows, without using it (SHADE's page on GET, a frontend's page through `/links/peek`). **Public**: the
 * token is the permission; anything that does not work answers the same `invalid` view.
 */
export async function viewLink(ctx: ServiceContext, input: LinkInput, now = new Date()): Promise<LinkView> {
  const link = parseInput(LinkInput, input)
  const found = await opened(ctx, link, now)
  if (!found) return invalidView(ctx)
  return LinkView.parse(await found.handler.view(found.owned, { subject: found.found.subject, left: found.found.left }))
}

/**
 * Uses a link (SHADE's page on POST, a frontend's page through `/links/redeem`): the owner does what it is for and
 * uses the link in the same transaction, at most as often as it was issued for. **Public**, as `viewLink`.
 */
export async function useLink(ctx: ServiceContext, input: RedeemLinkInput, now = new Date()): Promise<LinkView> {
  const { choice, ...link } = parseInput(RedeemLinkInput, input)
  const found = await opened(ctx, link, now)
  if (!found) return invalidView(ctx)
  const use = async (inTx: ServiceContext) => !!await redeemToken(inTx, { purpose: link.purpose, secret: link.token }, now)
  return LinkView.parse(await found.handler.redeem(found.owned, { subject: found.found.subject, left: found.found.left, ...(choice !== undefined ? { choice } : {}), use }))
}
