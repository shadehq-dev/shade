import * as z from 'zod'
import { buildHookProblem, isMaskedWebhook } from '../../../kernel/build-hooks'

export { buildHookProblem, isMaskedWebhook } from '../../../kernel/build-hooks'

/*
 * More than one frontend (decision 0017): sites besides SHADE's own (the Site URL setting) that show its content. Their visitors
 * may use the user API's routes (forms, page views, accounts), and publishing calls their deploy webhooks too.
 */

export interface Frontend {
  id: string
  name: string
  /** `https://app.example.com`: the user API accepts browsers from here. */
  origin: string
  /** Called (POST) when the site rebuilds; null when this frontend reads the API live. Masked (`maskWebhook`). */
  deployWebhookUrl: string | null
  /**
   * Why the stored build hook can't be saved again (`buildHookProblem`): `https` for a plain-http address stored
   * before build hooks had to be https. The form shows it; the rebuild fails.
   */
  deployWebhookProblem: 'address' | 'https' | null
  lastDeploy: { at: string, ok: boolean, error: string | null } | null
  createdAt: string
}

export const FrontendInput = z.object({
  name: z.string().trim().min(1, 'Required').max(80),
  /** The frontend's address; only its origin is kept. */
  address: z.url({ protocol: /^https?$/, message: 'Use an address such as https://www.example.com' }).max(500),
  /**
   * The build hook: strictly https (`buildHookProblem`, the rule `postWebhook` calls by). The mask sent back keeps the
   * stored address, which the service checks by the same rule.
   */
  deployWebhookUrl: z.url({ protocol: /^https?$/, message: 'Use an address such as https://www.example.com' }).max(2000)
    .refine(value => isMaskedWebhook(value) || buildHookProblem(value) !== 'address', { message: 'Use an address such as https://www.example.com' })
    .refine(value => isMaskedWebhook(value) || buildHookProblem(value) !== 'https', { message: 'A build hook must start with https://' })
    .nullable().default(null)
})
export type FrontendInput = z.infer<typeof FrontendInput>
