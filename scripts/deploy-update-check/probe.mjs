// The traffic of the update check (scripts/deploy-update-check.mjs): requests through Caddy at a steady rate, a stream
// that reconnects, and one slow upload. Caddy's certificates come from a test authority nobody trusts here, so the
// probe does not verify them; it connects to one address and names the domain in the request, as a browser would after
// DNS. Nothing in here prints a secret: cookies and tokens are only ever sent.
import { Agent, request } from 'node:https'
import { performance } from 'node:perf_hooks'

/** The one connection pool of a probe: browsers keep connections to a site open too, which is what a restart cuts. */
export const pool = () => new Agent({ keepAlive: true, maxSockets: 128, rejectUnauthorized: false })

/**
 * One request to `domain` through the proxy at `127.0.0.1:port`. Resolves with `{ status, body }` or `{ error }`; never
 * rejects. `body` may be a string, a buffer or a function that writes to the request (for a slow upload).
 */
export function send({ port, domain, path, method = 'GET', headers = {}, body, agent, timeoutMs = 10_000, wantBody = false }) {
  return new Promise((resolve) => {
    const chunks = []
    const req = request({ host: '127.0.0.1', port, servername: domain, path, method, agent, rejectUnauthorized: false, headers: { host: domain, ...headers } }, (res) => {
      res.on('data', chunk => wantBody && chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: wantBody ? Buffer.concat(chunks).toString('utf8') : '' }))
      res.on('error', error => resolve({ error: errorLabel(error) }))
    })
    req.setTimeout(timeoutMs, () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })))
    req.on('error', error => resolve({ error: errorLabel(error) }))
    if (typeof body === 'function') body(req)
    else req.end(body)
  })
}

const errorLabel = error => error.code ?? error.message

/**
 * Sends `routes` in turn, `rate` requests a second in all, until `stop()` is called; resolves with the samples.
 * A route is `{ name, domain, path, method, headers, body, ok(status) }`.
 */
export function startProbe({ port, routes, rate, agent }) {
  const samples = []
  const began = performance.now()
  const pending = new Set()
  let stopped = false
  let tick = 0
  const gap = 1000 / rate
  const fire = () => {
    if (stopped) return
    const route = routes[tick % routes.length]
    const at = performance.now() - began
    const job = send({ port, agent, ...route }).then((answer) => {
      samples.push({ route: route.name, at, ms: performance.now() - began - at, ok: answer.error === undefined && route.ok(answer.status), status: answer.status, error: answer.error })
    })
    pending.add(job)
    job.finally(() => pending.delete(job))
    tick++
    // Aim at the tick's own time, not "a gap after now", so a slow timer does not lower the rate.
    setTimeout(fire, Math.max(0, began + tick * gap - performance.now()))
  }
  fire()
  return {
    began,
    now: () => performance.now() - began,
    /** The samples so far (requests still under way are not in them). */
    peek: () => [...samples],
    async stop() {
      stopped = true
      await Promise.all(pending)
      return { samples, windowMs: performance.now() - began }
    }
  }
}

/**
 * A 20 MB file as a multipart upload, sent in pieces over `seconds` so it is still on its way when the admin is told to
 * stop. Resolves with `{ finished, status, error, ms, bytes, startedAt }` (`finished`: the library took it, 201).
 */
export async function upload({ port, domain, cookie, origin, bytes, seconds, agent, now }) {
  const boundary = `----updatecheck${Date.now().toString(16)}`
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="update-check.pdf"\r\nContent-Type: application/pdf\r\n\r\n`)
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`)
  const file = Buffer.alloc(bytes, 0x20)
  file.write('%PDF-1.4\n', 0)
  file.write('\n%%EOF\n', bytes - 7)
  const startedAt = now()
  const answer = await send({
    port, domain, agent, method: 'POST', path: '/api/media', timeoutMs: (seconds + 120) * 1000,
    headers: { cookie, origin, 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': String(head.length + bytes + tail.length) },
    body: (req) => {
      const pieces = 40
      const size = Math.ceil(bytes / pieces)
      req.write(head)
      let sent = 0
      const next = () => {
        if (sent >= bytes) return req.end(tail)
        req.write(file.subarray(sent, sent + size))
        sent += size
        setTimeout(next, (seconds * 1000) / pieces)
      }
      next()
    }
  })
  return { finished: answer.status === 201, status: answer.status, error: answer.error, ms: now() - startedAt, bytes, startedAt }
}

/**
 * Keeps a server-sent stream open at `path`, opening it again each time it ends (after `retryMs`, which is what a browser
 * does with the stream's `retry:`), until `stop()` is called. `connections()` has one entry per attempt.
 */
export function watchStream({ port, domain, path, headers, agent, now, retryMs = 500 }) {
  const connections = []
  let stopped = false
  let current = null
  const open = () => {
    if (stopped) return
    const connection = { openedAt: now() }
    connections.push(connection)
    let buffer = ''
    const retry = () => {
      // A stream cut by stop() is still open as far as the report goes.
      if (!stopped && connection.endedAt === undefined && connection.readyAt !== undefined) connection.endedAt = now()
      current = null
      setTimeout(open, retryMs)
    }
    const req = request({ host: '127.0.0.1', port, servername: domain, path, agent, rejectUnauthorized: false, headers: { host: domain, accept: 'text/event-stream', ...headers } }, (res) => {
      if (res.statusCode !== 200) {
        res.resume()
        res.on('end', retry)
        return
      }
      res.setEncoding('utf8')
      res.on('data', (text) => {
        buffer += text
        if (connection.readyAt === undefined && /^event: ready$/m.test(buffer)) connection.readyAt = now()
      })
      res.on('end', retry)
      res.on('error', retry)
    })
    current = req
    req.on('error', retry)
    req.end()
  }
  open()
  return {
    connections: () => connections,
    stop() {
      stopped = true
      current?.destroy()
    }
  }
}
