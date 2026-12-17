import * as z from 'zod'

/**
 * `notify` (decision 0013 point 20; decision 0002 point 9.6): the notification methods a module may reach people through, by name
 * (`email`; an SMS or WhatsApp notification method comes with its provider). A declared notification method no provider gives is never used:
 * its messages fall back to email.
 */
export const NotifyParamsSchema = z.strictObject({ methods: z.array(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, 'A notification method is lowercase letters, digits and -')).min(1).max(5) })
