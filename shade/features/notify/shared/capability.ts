import * as z from 'zod'

/** `notify` (decision 0010 point 25): its channels, email first. */
export const NotifyParamsSchema = z.strictObject({ channels: z.array(z.enum(['email'])).min(1).max(5) })
