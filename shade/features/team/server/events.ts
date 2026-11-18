import * as z from 'zod'
import { defineEvent } from '../../events/server/index.ts'

declare module '../../events/shared/events' {
  interface EventPayloads {
    /** The old and the new address, lower case. */
    'team.member.email-changed': { from: string, to: string }
  }
}

/**
 * A team member's email address changed (decision 0010 point 32, batch C8): their own change, confirmed with the link sent to
 * the new address, or an admin's edit. The subject is the member. This is how a plugin's own records follow an address
 * (an address watcher): it hears the event in `on`, with the `subscribe` capability, in its full view; the addresses are
 * personal data, so there is no external view for webhooks.
 */
defineEvent({
  name: 'team.member.email-changed',
  source: 'team',
  description: 'A team member\'s email address changed',
  data: z.strictObject({ from: z.string(), to: z.string() })
})
