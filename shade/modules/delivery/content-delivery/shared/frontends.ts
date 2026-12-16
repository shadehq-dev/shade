import * as z from 'zod'
import { BaseUpdatedAt } from '../../../../kernel/common.ts'
import { isMaskedWebhook } from '../../../../kernel/webhook-addresses.ts'
import { buildHookProblem } from './build-hooks.ts'

export { isMaskedWebhook } from '../../../../kernel/webhook-addresses.ts'
export { buildHookProblem } from './build-hooks.ts'

/*
 * More than one frontend (decision 0016): sites besides SHADE's own (the Site URL setting) that show its content. Their visitors
 * may use the account API's routes (forms, page views, accounts), and content delivery calls their build hooks too.
 */

export interface Frontend {
  id: string
  name: string
  /** `https://app.example.com`: the account API accepts browsers from here. */
  origin: string
  /** Called (POST) when the site rebuilds; null when this frontend reads the API live. Masked (`maskWebhook`). */
  buildHookUrl: string | null
  /**
   * Why the stored build hook can't be saved again (`buildHookProblem`): `https` for a plain-http address stored
   * before build hooks had to be https. The form shows it; the rebuild fails.
   */
  buildHookProblem: 'address' | 'https' | null
  /** Its preview route's path (`/preview`, C14), where core's preview links go; null for none. */
  previewPath: string | null
  /** Its page for signed links (`/links`, decision 0002 point 21.8), where SHADE's links land; null for SHADE's own page. */
  linksPath: string | null
  lastRebuild: { at: string, ok: boolean, error: string | null } | null
  /**
   * The builder's last report on a build (decision 0016 point 11.2), null until it reports: a frontend with a build hook
   * is purged only after a `succeeded` report.
   */
  lastBuild: { at: string, ok: boolean, error: string | null } | null
  /** When an admin last changed it: a change sends it back as `baseUpdatedAt`. */
  updatedAt: string
  createdAt: string
}

/**
 * An http(s) address, checked by a refinement so its message carries a key (decision 0003 point 19). The same sentence, without
 * a key, for a value that is not a string or is too long.
 */
const ADDRESS_EXAMPLE = 'Use an address such as https://www.example.com'
const httpUrl = z.url({ protocol: /^https?$/ })

export const FrontendInput = z.object({
  name: z.string().trim().refine(value => value.length >= 1, { message: 'Required', params: { key: 'common.errors.required' } }).max(80),
  /** The frontend's address; only its origin is kept. */
  address: z.string({ message: ADDRESS_EXAMPLE })
    .refine(value => httpUrl.safeParse(value).success, { message: 'Use an address such as https://www.example.com', params: { key: 'contentDelivery.errors.addressExample' } }).max(500),
  /**
   * The build hook: strictly https (`buildHookProblem`, the rule `postWebhook` calls by). The mask sent back keeps the
   * stored address, which the service checks by the same rule.
   */
  buildHookUrl: z.string({ message: ADDRESS_EXAMPLE })
    .refine(value => httpUrl.safeParse(value).success, { message: 'Use an address such as https://www.example.com', params: { key: 'contentDelivery.errors.addressExample' } }).max(2000)
    .refine(value => isMaskedWebhook(value) || buildHookProblem(value) !== 'address', { message: 'Use an address such as https://www.example.com', params: { key: 'contentDelivery.errors.addressExample' } })
    .refine(value => isMaskedWebhook(value) || buildHookProblem(value) !== 'https', { message: 'A build hook must start with https://', params: { key: 'contentDelivery.errors.buildHookHttps' } })
    .nullable().default(null),
  /** Its preview route's path (C14): starts with `/`, no query or fragment (the link adds `?token=…`). */
  previewPath: z.string().trim()
    .refine(value => /^\/[^?#\s]*$/.test(value), { message: 'Use a path such as /preview', params: { key: 'contentDelivery.errors.previewPathExample' } }).max(200)
    .nullable().default(null),
  /** Its page for signed links: starts with `/`, no query or fragment (a link adds `?owner=…&purpose=…&token=…`). */
  linksPath: z.string().trim()
    .refine(value => /^\/[^?#\s]*$/.test(value), { message: 'Use a path such as /links', params: { key: 'contentDelivery.errors.linksPathExample' } }).max(200)
    .nullable().default(null)
})
export type FrontendInput = z.infer<typeof FrontendInput>

/** A change to a frontend, with its `updatedAt` as the form loaded it: a change on a form someone else saved since is refused. */
export const UpdateFrontendInput = FrontendInput.extend({ baseUpdatedAt: BaseUpdatedAt })
