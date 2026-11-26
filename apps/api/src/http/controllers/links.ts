import { invalidView, linkPage, linkTheme, useLink, viewLink } from '@shadestack/core/services'
import { LinkInput, RedeemLinkInput } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { baseContext } from '../context.ts'
import { body } from '../input.ts'

/*
 * Signed links on the account API (decision 0002 point 21.8; routes/account.ts). SHADE's own page: `GET /links?owner=&purpose=&token=`
 * shows the link, its form POSTs the same fields back. A frontend's own page: `POST /links/peek` and `POST /links/redeem`
 * with the link in a JSON body, answering the same `LinkView` as data. The token is the permission (no cookie is read,
 * so a forged request needs the token itself); it travels in a POST body to be used, and the request log keeps the route,
 * never the address.
 */

const noStore = (c: Ctx) => c.header('cache-control', 'no-store')

/** The context of a visitor's call: nobody signed in; the link's owner acts on it as itself. */
const visitor = (c: Ctx) => baseContext(c.var.runtime, 'api')

/** SHADE's page for the link's fields (`owner`, `purpose`, `token`), from the address or the form. */
async function page(c: Ctx, fields: Record<string, unknown>, use: boolean): Promise<Response> {
  const ctx = visitor(c)
  const parsed = (use ? RedeemLinkInput : LinkInput).safeParse(fields)
  const view = !parsed.success ? await invalidView(ctx) : use ? await useLink(ctx, parsed.data) : await viewLink(ctx, parsed.data)
  const hidden: Record<string, string> = parsed.success ? { owner: parsed.data.owner, purpose: parsed.data.purpose, token: parsed.data.token } : {}
  // The form posts to this same route, relative to the page's address, with the link in hidden fields.
  const response = linkPage(view, { action: 'links', hidden }, await linkTheme(ctx))
  // Its policy allows its one stylesheet by hash; the API's own would refuse it.
  c.set('pagePolicy', response.headers.get('content-security-policy') ?? undefined)
  return response
}

export const show = async (c: Ctx) => page(c, c.req.query(), false)
export const submit = async (c: Ctx) => page(c, await c.req.parseBody(), true)

export async function peek(c: Ctx) {
  noStore(c)
  return c.json(await viewLink(visitor(c), await body(c, LinkInput)))
}

export async function redeem(c: Ctx) {
  noStore(c)
  return c.json(await useLink(visitor(c), await body(c, RedeemLinkInput)))
}
