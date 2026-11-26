import * as z from 'zod'

/**
 * `channels` (decision 0013): the kinds of message a plugin sends to the team's chats, each with what it is about
 * (`{ kinds: { submission: 'A form was sent' } }`), each a line of the consent. Which channels take a kind is the
 * admins' to set on the Channels screen.
 */
export const ChannelsParamsSchema = z.strictObject({
  kinds: z.record(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, 'A kind is lowercase letters, digits and -'), z.string().trim().min(1).max(200))
    .refine(kinds => Object.keys(kinds).length >= 1 && Object.keys(kinds).length <= 20, 'Declare 1 to 20 kinds')
})
