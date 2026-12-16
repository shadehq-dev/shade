import { and, eq } from 'drizzle-orm'
import { recordAudit } from '../../../kernel/events/index.ts'
import { systemContext, type ServiceContext, inTransaction } from '../../../kernel/context.ts'
import { teamMemberIdOf } from '../../../kernel/actor.ts'
import { toAccountId, type OrganisationId } from '../../../kernel/identity/ids.ts'
import { composeEmail, isEmailConfigured, sendEmail } from '../../../modules/email/email/server/index.ts'
import { conflict } from '../../../kernel/errors.ts'
import { coreCatalogue, messagesFrom } from '../../../kernel/messages.ts'
import { readSiteSettings } from '../../../modules/settings/settings/server/index.ts'
import { settingsIn } from '../../../modules/settings/settings/shared/index.ts'
import { ORGANISATION_INVITE_DAYS, type OrganisationRank } from '../shared/organisations.ts'
import { accounts } from './accounts.sql.ts'
import { isConfirmed } from './auth-store.ts'
import { organisationInvites, organisationMembers, organisations } from './organisations.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../kernel/data/module-data.ts'

/*
 * Invitations to an organisation (decision 0009 point 24). An invitation is a membership waiting for an accepted
 * address: its link is a signed link (codes, decision 0002 point 21.8), issued for 7 days and one use, its subject the
 * invitation's id. Accepting needs an account with the invited address, confirmed: following the link proves the
 * address, the account must already have it. The links themselves are the business layer's (codes), which this part
 * can't use: codes lends it how to issue one (`useInviteLinks`) and serves the link's page with `inviteForLink` and
 * `acceptInvite`.
 */

const INVITE_MS = ORGANISATION_INVITE_DAYS * 24 * 60 * 60 * 1000

/** How an invitation's link is issued: codes registers it (business layer), so accounts never imports it. */
interface InviteLinks {
  /** A signed link for the invitation, for `expiresInMs` and one use, in the caller's transaction; null without the API's address. */
  issue: (ctx: ServiceContext, inviteId: string, expiresInMs: number) => Promise<string | null>
}
let links: InviteLinks | null = null

/** Lends the accounts part a way to issue invitation links (codes, as SHADE loads). */
export function useInviteLinks(issuer: InviteLinks): void {
  links = issuer
}

/** An invitation ready to be emailed. */
interface IssuedInvite {
  email: string
  organisation: string
  rank: OrganisationRank
  url: string | null
}

/** Writes an invitation, replacing an open one for the same address, and issues its link, in the caller's transaction. */
export async function createInvite(ctx: ServiceContext, organisation: { id: OrganisationId, name: string }, wanted: { email: string, rank: OrganisationRank }, by: { team: true } | { account: string }): Promise<IssuedInvite> {
  if (!links) throw new Error('Invitation links are not set up: codes registers them as SHADE loads')
  // Checked before anything is written: an invitation goes out by email, or not at all.
  if (!await isEmailConfigured(ctx)) throw conflict({ key: 'accounts.errors.setUpEmail' }, 'Set up email first: invitations go out by email')
  const now = new Date()
  await db(ctx).delete(organisationInvites).where(and(eq(organisationInvites.organisationId, organisation.id), eq(organisationInvites.email, wanted.email)))
  const [row] = await db(ctx).insert(organisationInvites).values({
    organisationId: organisation.id,
    email: wanted.email,
    rank: wanted.rank,
    invitedByAccount: 'account' in by ? toAccountId(by.account) : null,
    // The system (the command line) is no team member.
    invitedByTeamMember: 'team' in by ? teamMemberIdOf(ctx) : null,
    expiresAt: new Date(now.getTime() + INVITE_MS)
  }).returning({ id: organisationInvites.id })
  const url = await links.issue(ctx, row!.id, INVITE_MS)
  return { email: wanted.email, organisation: organisation.name, rank: wanted.rank, url }
}

/**
 * Emails an invitation, in the site's default language, through the email service (decision 0013 point 23: its wording
 * an admin may edit). Without the API's address there is no link to send: the invitation waits, and inviting again
 * sends it.
 */
export async function sendInvite(ctx: ServiceContext, invite: IssuedInvite): Promise<void> {
  if (!invite.url) throw new Error('The invitation has no link: SHADE_API_URL is not set')
  const site = await readSiteSettings(ctx)
  const language = site.languages.default
  const membership = rankWord(language, invite.rank)
  const message = await composeEmail(ctx, 'accounts.organisation-invite', language, {
    siteName: settingsIn(site, language).siteName,
    organisation: invite.organisation.replace(/[\r\n]+/g, ' ').trim(),
    membership,
    link: invite.url
  })
  await sendEmail(systemContext(ctx, 'organisation-invite', ctx.via), { to: [invite.email], ...message }, { source: 'accounts', link: true })
}

/** The Membership's word for an email or a link's page. */
export const rankWord = (language: string, rank: OrganisationRank): string =>
  messagesFrom(coreCatalogue(), language, language, 'SHADE').t(`organisationInvite.ranks.${rank}`)

/** What an invitation's link shows: null when it was withdrawn, replaced or has expired. */
export async function inviteForLink(ctx: DataContext, inviteId: string, now = new Date()): Promise<{ organisation: string, email: string, rank: OrganisationRank } | null> {
  const [row] = await db(ctx).select({ organisation: organisations.name, email: organisationInvites.email, rank: organisationInvites.rank, expiresAt: organisationInvites.expiresAt })
    .from(organisationInvites).innerJoin(organisations, eq(organisations.id, organisationInvites.organisationId))
    .where(eq(organisationInvites.id, inviteId))
  return row && row.expiresAt > now ? { organisation: row.organisation, email: row.email, rank: row.rank } : null
}

/** What accepting an invitation did. */
type AcceptedInvite
  = | { outcome: 'joined' | 'member-already', organisation: string, rank: OrganisationRank }
  /** No account has the invited address confirmed yet: nothing changed, the link still works. */
    | { outcome: 'no-account', organisation: string, email: string }
  /** Withdrawn, replaced, expired or used meanwhile. */
    | { outcome: 'gone' }

/**
 * Accepts an invitation through its link: the account with the invited address, confirmed, joins with the invited place,
 * and the link is used (`use`, in the same transaction). Without such an account nothing changes. Audited.
 */
export async function acceptInvite(ctx: ServiceContext, inviteId: string, use: (ctx: ServiceContext) => Promise<boolean>, now = new Date()): Promise<AcceptedInvite> {
  return inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [invite] = await tx.select().from(organisationInvites).where(eq(organisationInvites.id, inviteId)).for('update')
    if (!invite || invite.expiresAt <= now) return { outcome: 'gone' }
    const [organisation] = await tx.select().from(organisations).where(eq(organisations.id, invite.organisationId)).for('update')
    if (!organisation) return { outcome: 'gone' }
    const [account] = await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.email, invite.email))
    if (!account || !await isConfirmed(tx, account.id)) return { outcome: 'no-account', organisation: organisation.name, email: invite.email }
    if (!await use(inTx)) return { outcome: 'gone' }
    await tx.delete(organisationInvites).where(eq(organisationInvites.id, invite.id))
    const [joined] = await tx.insert(organisationMembers).values({ organisationId: organisation.id, accountId: account.id, rank: invite.rank })
      .onConflictDoNothing().returning({ id: organisationMembers.id })
    if (!joined) return { outcome: 'member-already', organisation: organisation.name, rank: invite.rank }
    await recordAudit(inTx, ctx, { action: 'accounts.organisations', targetType: 'organisation', targetId: organisation.id, summary: `Accepted an invitation as ${invite.rank}`, meta: { account: account.id, rank: invite.rank } })
    return { outcome: 'joined', organisation: organisation.name, rank: invite.rank }
  })
}
