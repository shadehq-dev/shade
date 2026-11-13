import { isIP } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import { OutboundFailure, OutboundRefusal, targetOf, type WebSocketConnector, type WebSocketPeer } from '@shadestack/core/services'
import { WebSocket, type RawData } from 'ws'

/*
 * The WebSocket client of a plugin's long-lived connections (decision 0010 point 28), the process thread's
 * `webSocket` for `ctx.connections`. With `http/sockets.ts` (visitors' sockets, decision 0011 point 21) the only place that
 * knows the WebSocket library (`ws`), so the kernel has none.
 *
 * Every property of the way out is kept here: the connection goes to the address the kernel checked and to no other
 * (`createConnection` hands `ws` a TLS socket to that address, so there is no second lookup), with the certificate
 * checked against the host name; no redirect is followed; a message is at most `maxPayload` bytes, which `ws` checks
 * from a frame's header, before reading it; no compression is offered; and the headers are the ones the kernel allowed,
 * so `Host`, `Upgrade`, `Connection` and `Sec-WebSocket-*` are `ws`'s own.
 */

const text = (data: RawData): Buffer => (Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data))

/** A code that says the socket ended without a close frame: no code to report. */
const ABNORMAL = new Set([1005, 1006])

export const connectWebSocket: WebSocketConnector = (request, handlers) => new Promise<WebSocketPeer>((resolve, reject) => {
  const { url, address, seams } = request
  const port = Number(url.port || 443)
  const target = seams.dial?.(address, port) ?? { host: address, port }
  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  const socket = new WebSocket(url, [...request.protocols], {
    headers: request.headers,
    followRedirects: false,
    maxPayload: request.maxPayload,
    perMessageDeflate: false,
    handshakeTimeout: request.connectMs,
    // Pinned: the checked address, TLS checked against the name; `ws` does no lookup of its own.
    createConnection: () => tlsConnect({ host: target.host, port: target.port, servername: isIP(hostname) ? '' : hostname, ...(seams.ca ? { ca: seams.ca } : {}) })
  })
  let opened = false
  let violation: { kind: 'too-large' | 'protocol', code: number } | undefined
  const onAbort = () => socket.terminate()
  request.signal.addEventListener('abort', onAbort, { once: true })

  socket.on('unexpected-response', (_request, response) => {
    response.destroy()
    const status = response.statusCode ?? 0
    reject(status >= 300 && status < 400
      ? new OutboundRefusal('redirects', targetOf(url))
      : new OutboundFailure('connection', targetOf(url), `${targetOf(url)} answered ${status} instead of switching to a WebSocket`))
    socket.terminate()
  })
  socket.on('open', () => {
    opened = true
    request.signal.removeEventListener('abort', onAbort)
    resolve({
      send: data => socket.send(data),
      ping: () => socket.ping(),
      close: code => socket.close(code),
      terminate: () => socket.terminate(),
      pause: () => socket.pause(),
      resume: () => socket.resume(),
      get queued() {
        return socket.bufferedAmount
      }
    })
  })
  socket.on('message', (data: RawData, isBinary: boolean) => {
    handlers.activity()
    const bytes = text(data)
    handlers.message(isBinary ? new Uint8Array(bytes) : bytes.toString('utf8'))
  })
  socket.on('ping', () => handlers.activity())
  socket.on('pong', () => handlers.activity())
  socket.on('error', (error: Error & { code?: string }) => {
    if (!opened) {
      request.signal.removeEventListener('abort', onAbort)
      if (request.signal.aborted) reject(request.signal.reason)
      else if (/handshake has timed out/i.test(error.message)) reject(new OutboundFailure('timeout', targetOf(url)))
      else reject(error)
      return
    }
    // A frame `ws` refused: too long (before it was read), or not as the protocol says.
    if (error.code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH') violation = { kind: 'too-large', code: 1009 }
    else if (error.code === 'WS_ERR_INVALID_UTF8') violation = { kind: 'protocol', code: 1007 }
    else if (error.code?.startsWith('WS_ERR_')) violation = { kind: 'protocol', code: 1002 }
  })
  socket.on('close', (code: number) => {
    request.signal.removeEventListener('abort', onAbort)
    if (opened) handlers.closed(violation ? { code: violation.code, violation: violation.kind } : ABNORMAL.has(code) ? {} : { code })
  })
})
