import * as z from 'zod'
import { defineEvent } from '../../../../kernel/events/index.ts'

declare module '../../../../kernel/events/shared' {
  interface EventPayloads {
    /** The old and the new address, lower case. */
    'team.member.email-changed': { from: string, to: string }
  }
}

/**
 * A team member's email address changed (decision 0013 point 25, batch C8): their own change, confirmed with the link sent to
 * the new address, or an admin's edit. The subject is the member. This is how a module's own records follow an address
 * (an address watcher): it hears the event in `on`, with the `subscribe` capability, in its full view; the addresses are
 * personal data, so there is no external view for webhooks.
 */
defineEvent({
  name: 'team.member.email-changed',
  source: 'team',
  description: 'A team member\'s email address changed',
  data: z.strictObject({ from: z.string(), to: z.string() }),
  // Audited by the bus when emitted (decision 0019 point 9, RS4c): the member's own change, confirmed with the link,
  // is this event's audit entry; an admin's edit of the address audits `team.manage` beside it.
  audit: {
    action: 'team.update',
    summary: data => `Changed their email from ${(data as { from: string }).from} to ${(data as { to: string }).to}`
  }
})
