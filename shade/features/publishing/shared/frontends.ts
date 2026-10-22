import * as z from 'zod'

/*
 * More than one frontend (decision 0017): sites besides SHADE's own (the Site URL setting) that show its content. Their visitors
 * may use the user API's routes (forms, page views, accounts), and publishing calls their deploy webhooks too.
 */

export interface Frontend {
  id: string
  name: string
  /** `https://app.example.com`: the user API accepts browsers from here. */
  origin: string
  /** Called (POST) when the site rebuilds; null when this frontend reads the API live. */
  deployWebhookUrl: string | null
  lastDeploy: { at: string, ok: boolean, error: string | null } | null
  createdAt: string
}

export const FrontendInput = z.object({
  name: z.string().trim().min(1, 'Required').max(80),
  /** The frontend's address; only its origin is kept. */
  address: z.url({ protocol: /^https?$/, message: 'Use an address such as https://www.example.com' }).max(500),
  deployWebhookUrl: z.url({ protocol: /^https?$/, message: 'Use an address such as https://www.example.com' }).max(2000).nullable().default(null)
})
export type FrontendInput = z.infer<typeof FrontendInput>
