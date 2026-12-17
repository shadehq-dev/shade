import { acceptInvite, inviteForLink, rankWord, useInviteLinks } from '../../../../modules/accounts/accounts/server/index.ts'
import { readSiteSettings } from '../../../../modules/settings/settings/server/index.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { coreCatalogue, messagesFrom } from '../../../../kernel/messages.ts'
import type { LinkView } from '../shared/codes.ts'
import { invalidView, issueLink, registerLinkPurpose } from './links.ts'

/*
 * The link of an invitation to an organisation (decision 0009 point 24), one of core's own link purposes: the accounts
 * part keeps the invitations and lends this part nothing but the subject; this part issues the link and serves its page.
 * Following it proves the address; pressing the button joins with the account that has that address, confirmed. Without
 * one, the page says to sign up with the address first, and the link keeps working until it runs out.
 */

const PURPOSE = 'organisation-invite'

useInviteLinks({
  issue: async (ctx, inviteId, expiresInMs) => (await issueLink(ctx, { purpose: PURPOSE, subject: inviteId, expiresInMs, maxUses: 1 })).url
})

async function words(ctx: ServiceContext) {
  const language = (await readSiteSettings(ctx)).languages.default
  return messagesFrom(coreCatalogue(), language, language, 'SHADE')
}

registerLinkPurpose('core', PURPOSE, {
  view: async (ctx, link): Promise<LinkView> => {
    const invite = link.left > 0 ? await inviteForLink(ctx, link.subject) : null
    if (!invite) return invalidView(ctx)
    const t = await words(ctx)
    const values = { organisation: invite.organisation, membership: rankWord(t.language, invite.rank), email: invite.email }
    return {
      status: 'open',
      language: t.language,
      title: t.t('organisationInvite.title', values),
      text: [t.t('organisationInvite.text', values), t.t('organisationInvite.account', values)],
      action: { button: t.t('organisationInvite.accept') }
    }
  },
  redeem: async (ctx, link): Promise<LinkView> => {
    const accepted = await acceptInvite(ctx, link.subject, link.use)
    if (accepted.outcome === 'gone') return invalidView(ctx)
    const t = await words(ctx)
    if (accepted.outcome === 'no-account') {
      const values = { organisation: accepted.organisation, email: accepted.email }
      return {
        status: 'open',
        language: t.language,
        title: t.t('organisationInvite.noAccountTitle', values),
        text: [t.t('organisationInvite.noAccount', values)],
        action: { button: t.t('organisationInvite.accept') }
      }
    }
    const values = { organisation: accepted.organisation, membership: rankWord(t.language, accepted.rank) }
    return {
      status: 'closed',
      language: t.language,
      title: t.t('organisationInvite.joinedTitle', values),
      text: [t.t(accepted.outcome === 'joined' ? 'organisationInvite.joined' : 'organisationInvite.memberAlready', values)]
    }
  }
})
