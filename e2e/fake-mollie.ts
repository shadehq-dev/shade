import { createServer, type Server } from 'node:http'

/**
 * A stand-in for Mollie's API and hosted checkout, for the site tests (the payments plugin is pointed at
 * it with SHADE_PROVIDER_URLS, `payments.mollie`). It keeps payments in memory; its checkout page has a button that pays, calls the webhook like
 * Mollie does (`id=tr_…`, form-encoded) and sends the customer back, and one that sends the customer back first and
 * pays `LATER_MS` after, as a bank that confirms a little late does (the order page waits for it, decision 0013 point
 * 24).
 */
/** How long the second button's payment comes after the customer is back. */
export const LATER_MS = 2000

export function startFakeMollie(port: number): Promise<Server> {
  const kept = new Map<string, { status: string, value: string, currency: string, redirectUrl: string, webhookUrl: string }>()
  const base = `http://localhost:${port}`
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    const body = Buffer.concat(chunks).toString('utf8')
    const url = new URL(request.url ?? '/', base)
    const json = (status: number, value: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' })
      response.end(JSON.stringify(value))
    }

    if (request.method === 'POST' && url.pathname === '/v2/payments') {
      const input = JSON.parse(body) as { amount: { value: string, currency: string }, redirectUrl: string, webhookUrl: string }
      const id = `tr_fake${kept.size + 1}`
      kept.set(id, { status: 'open', value: input.amount.value, currency: input.amount.currency, redirectUrl: input.redirectUrl, webhookUrl: input.webhookUrl })
      return json(201, { id, status: 'open', _links: { checkout: { href: `${base}/checkout/${id}` } } })
    }
    const payment = /^\/v2\/payments\/(tr_\w+)$/.exec(url.pathname)
    if (request.method === 'GET' && payment && kept.has(payment[1]!)) {
      const found = kept.get(payment[1]!)!
      return json(200, { id: payment[1], status: found.status, amount: { value: found.value, currency: found.currency } })
    }
    if (request.method === 'POST' && /^\/v2\/payments\/tr_\w+\/refunds$/.test(url.pathname)) return json(201, { id: 're_fake1' })

    const checkout = /^\/checkout\/(tr_\w+)(\/pay)?$/.exec(url.pathname)
    if (checkout && kept.has(checkout[1]!)) {
      const found = kept.get(checkout[1]!)!
      if (request.method === 'GET') {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        return response.end(`<!doctype html><title>Mollie (test)</title><p>Te betalen: € ${found.value}</p><form method="post" action="/checkout/${checkout[1]}/pay"><button>Betalen</button><button name="later" value="1">Betalen, later bevestigd</button></form>`)
      }
      const pay = async () => {
        found.status = 'paid'
        await fetch(found.webhookUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `id=${checkout[1]}` })
      }
      if (new URLSearchParams(body).get('later') === '1') setTimeout(() => void pay().catch(() => {}), LATER_MS)
      else await pay()
      response.writeHead(303, { location: found.redirectUrl })
      return response.end()
    }
    json(404, { detail: 'Not found' })
  })
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve(server)))
}
