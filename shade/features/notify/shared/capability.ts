import * as z from 'zod'

/**
 * `notify` (decision 0010 point 25; decision 0049 point 9.6): the channels a plugin may reach people through, by name
 * (`email`; an SMS or WhatsApp channel comes with its provider). A declared channel no provider gives is never used:
 * its messages fall back to email.
 */
export const NotifyParamsSchema = z.strictObject({ channels: z.array(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, 'A channel is lowercase letters, digits and -')).min(1).max(5) })
