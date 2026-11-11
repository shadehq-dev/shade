import { lookup } from 'node:dns/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import { pipeline, type Readable } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'
import { isInternalAddress } from './internal-networks.ts'
import { span } from './trace.ts'

/*
 * One way out for plugins (decision 0008 point 3): a trusted plugin's `pluginFetch` and an untrusted plugin's `fetch`
 * through the sandbox's `/egress` both call out here, under the same rules.
 *
 * - The caller's policy says, for the address asked for and for every redirect, whether it may be called (the
 *   scheme, the port, the host it declared).
 * - The host's name is resolved once per hop, and every address it gives must be public (`isInternalAddress`): no
 *   private, loopback, link-local (cloud metadata), carrier-grade NAT, unique-local, multicast or reserved address, in
 *   IPv4 or IPv6, nor an IPv6 form carrying one. A literal IP address is judged the same way.
 * - The connection goes to the address that was checked, never to a second lookup's answer, so DNS rebinding can't
 *   swap it. TLS still checks the certificate against the host's name.
 * - Redirects are followed here, by hand, at most five, each hop checked like the first; credentials go no further
 *   than their own origin.
 * - The whole call, redirects and the answer's body included, has 10 seconds; the body at most 5 MB, after
 *   decompression, read up to the cap only.
 */

export const OUTBOUND_TIMEOUT_MS = 10_000
export const OUTBOUND_MAX_BYTES = 5 * 1024 * 1024
export const OUTBOUND_MAX_REDIRECTS = 5

/**
 * Why a call was refused: not an address (`address`), a scheme or port the policy doesn't allow, a host it doesn't
 * allow, an address inside the server's own network (`internal`), or too many redirects (`redirects`).
 */
export type OutboundRefusalReason = 'address' | 'scheme' | 'port' | 'host' | 'internal' | 'redirects'

/** A call the rules refuse. `target` is the scheme and host only: a path or query can hold a secret token. */
export class OutboundRefusal extends Error {
  override name = 'OutboundRefusal'
  readonly reason: OutboundRefusalReason
  readonly target: string
  constructor(reason: OutboundRefusalReason, target: string) {
    super(`Refused ${target} (${reason})`)
    this.reason = reason
    this.target = target
  }
}

/** Why a call that was allowed did not give an answer: too slow, too large, a host not found, no connection. */
export type OutboundFailureReason = 'timeout' | 'size' | 'unresolved' | 'connection'

const FAILURE_WORDS: Record<OutboundFailureReason, (target: string) => string> = {
  timeout: target => `The request to ${target} took longer than ${OUTBOUND_TIMEOUT_MS / 1000} seconds`,
  size: target => `The answer from ${target} is larger than ${OUTBOUND_MAX_BYTES / (1024 * 1024)} MB`,
  unresolved: target => `The host of ${target} was not found`,
  connection: target => `${target} could not be reached`
}

/** A call that was allowed but failed (not a refusal: nothing is counted against the plugin). */
export class OutboundFailure extends Error {
  override name = 'OutboundFailure'
  readonly reason: OutboundFailureReason
  readonly target: string
  constructor(reason: OutboundFailureReason, target: string, message = FAILURE_WORDS[reason](target)) {
    super(message)
    this.reason = reason
    this.target = target
  }
}

/** The policy's answer for one hop: allowed (`internal`: an address inside the network too), or refused and why. */
export type OutboundVerdict = { allow: true, internal?: boolean } | { allow: false, reason: OutboundRefusalReason }

/** What a caller may call: asked for the address asked for (`hop` 0) and for each redirect (1, 2…). */
export interface OutboundPolicy {
  check: (url: URL, hop: number) => OutboundVerdict
}

/** One request as it goes out, to the address that was checked. */
export interface OutboundRequest {
  method: string
  headers: Headers
  body: Uint8Array<ArrayBuffer> | null
  /** The checked address the connection goes to. */
  address: string
  signal: AbortSignal
}

/** Stand-ins for tests: never the real internet. */
export interface OutboundSeams {
  /** Resolves a host's name to its addresses (default: the system's resolver, every address). */
  resolve?: (host: string) => Promise<string[]>
  /** Where the connection to a checked address really goes (a local test server). */
  dial?: (address: string, port: number) => { host: string, port: number }
  /** Certificate authorities to trust instead of the system's (a test server's own certificate). */
  ca?: string
  /** The connection itself, as a `fetch`-like function given the checked address (tests without a server). */
  send?: (url: URL, request: OutboundRequest) => Promise<Response>
}

export interface OutboundOptions extends OutboundSeams {
  timeoutMs?: number
  maxBytes?: number
  maxRedirects?: number
  /** `follow` (default): redirects followed here, each checked; `manual`: a redirect is the answer; `error`: refused. */
  redirect?: RequestRedirect
}

const NULL_BODY = new Set([101, 103, 204, 205, 304])
const REDIRECTS = new Set([301, 302, 303, 307, 308])
/** Headers the connection sets itself: never the caller's. */
const CONNECTION_HEADERS = ['host', 'connection', 'content-length', 'transfer-encoding', 'keep-alive', 'upgrade', 'proxy-connection', 'te', 'trailer', 'expect']
/** Credentials that stay with their own origin when a redirect leaves it (as `fetch` does). */
const CREDENTIAL_HEADERS = ['authorization', 'cookie', 'proxy-authorization']

/** The scheme and host of an address, for messages: never its path or query. */
export const targetOf = (url: URL) => `${url.protocol}//${url.host}`

/** The host an address points to, for a span (decision 0033 point 3): never its path, query or credentials; `invalid` for what isn't an address. */
export function hostOf(input: string | URL): string {
  try {
    return new URL(String(input)).hostname
  } catch {
    return 'invalid'
  }
}

/** An answer before its body is read. */
export interface RawAnswer {
  status: number
  statusText: string
  headers: Headers
  body: AsyncIterable<Uint8Array> | null
  discard: () => void
}

const resolveHost = async (host: string): Promise<string[]> => (await lookup(host, { all: true, verbatim: true })).map(entry => entry.address)

/** `promise`, or the signal's reason once it aborts. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

/** The address to connect to: every address of the host must be public, unless the policy allowed an internal one. */
export async function checkedAddress(url: URL, internal: boolean, options: OutboundSeams, signal: AbortSignal): Promise<string> {
  const host = url.hostname.replace(/^\[|\]$/g, '')
  let addresses: string[]
  if (isIP(host)) {
    addresses = [host]
  } else {
    try {
      addresses = await abortable((options.resolve ?? resolveHost)(host), signal)
    } catch (error) {
      if (signal.aborted) throw error
      throw new OutboundFailure('unresolved', targetOf(url))
    }
  }
  if (!addresses.length) throw new OutboundFailure('unresolved', targetOf(url))
  if (!internal && addresses.some(isInternalAddress)) throw new OutboundRefusal('internal', targetOf(url))
  return addresses[0]!
}

/** The body, decompressed as the answer says (and those headers dropped, as `fetch` does). */
function decoded(stream: Readable, headers: Headers): Readable {
  const encoding = headers.get('content-encoding')?.trim().toLowerCase()
  const decoder = encoding === 'gzip' || encoding === 'x-gzip'
    ? createGunzip()
    : encoding === 'deflate' ? createInflate() : encoding === 'br' ? createBrotliDecompress() : null
  if (!decoder) return stream
  headers.delete('content-encoding')
  headers.delete('content-length')
  return pipeline(stream, decoder, () => {})
}

/** The connection, over Node's own http and https, to the checked address only: no second lookup. */
export function nodeSend(url: URL, request: OutboundRequest, options: OutboundSeams): Promise<RawAnswer> {
  return new Promise((resolve, reject) => {
    const secure = url.protocol === 'https:'
    const port = Number(url.port || (secure ? 443 : 80))
    const target = options.dial?.(request.address, port) ?? { host: request.address, port }
    const hostname = url.hostname.replace(/^\[|\]$/g, '')
    const headers: Record<string, string> = {}
    request.headers.forEach((value, name) => {
      headers[name] = value
    })
    headers.host = url.host
    headers['accept-encoding'] ??= 'gzip, deflate, br'
    if (request.body) headers['content-length'] = String(request.body.byteLength)
    const outgoing = (secure ? httpsRequest : httpRequest)({
      host: target.host,
      port: target.port,
      method: request.method,
      path: `${url.pathname}${url.search}`,
      headers,
      agent: false,
      signal: request.signal,
      // TLS: SNI and the certificate check use the host's name, while the socket goes to the checked address.
      ...(secure ? { servername: isIP(hostname) ? '' : hostname, ...(options.ca ? { ca: options.ca } : {}) } : {})
    }, (answer) => {
      const answerHeaders = new Headers()
      for (const [name, value] of Object.entries(answer.headers)) {
        if (value === undefined) continue
        for (const one of Array.isArray(value) ? value : [value]) answerHeaders.append(name, one)
      }
      resolve({
        status: answer.statusCode ?? 0,
        statusText: answer.statusMessage ?? '',
        headers: answerHeaders,
        body: decoded(answer, answerHeaders),
        discard: () => answer.destroy()
      })
    })
    outgoing.on('error', reject)
    outgoing.end(request.body ? Buffer.from(request.body) : undefined)
  })
}

/** A test's stand-in connection, its `Response` read as an answer. */
export async function seamSend(send: NonNullable<OutboundSeams['send']>, url: URL, request: OutboundRequest): Promise<RawAnswer> {
  const response = await send(url, request)
  return {
    status: response.status,
    statusText: response.statusText,
    headers: new Headers(response.headers),
    body: response.body as AsyncIterable<Uint8Array> | null,
    discard: () => void response.body?.cancel().catch(() => {})
  }
}

/** The answer as a `Response`, its body read up to the cap. */
async function toResponse(raw: RawAnswer, method: string, url: URL, maxBytes: number): Promise<Response> {
  if (raw.status < 200 || raw.status > 599) {
    raw.discard()
    throw new OutboundFailure('connection', targetOf(url))
  }
  const init = { status: raw.status, statusText: raw.statusText, headers: raw.headers }
  if (NULL_BODY.has(raw.status) || method === 'HEAD' || !raw.body) {
    raw.discard()
    return new Response(null, init)
  }
  const declared = Number(raw.headers.get('content-length'))
  if (raw.headers.has('content-length') && Number.isFinite(declared) && declared > maxBytes) {
    raw.discard()
    throw new OutboundFailure('size', targetOf(url))
  }
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of raw.body) {
    size += chunk.byteLength
    if (size > maxBytes) {
      raw.discard()
      throw new OutboundFailure('size', targetOf(url))
    }
    chunks.push(chunk)
  }
  return new Response(Buffer.concat(chunks), init)
}

/** The address asked for, or a refusal: not an address, not http(s), or with a user name or password in it. */
function parseTarget(input: string | URL): URL {
  let url: URL
  try {
    url = new URL(String(input))
  } catch {
    throw new OutboundRefusal('address', 'that address')
  }
  if (url.username || url.password) throw new OutboundRefusal('address', targetOf(url))
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new OutboundRefusal('scheme', `${url.protocol}`)
  url.hash = ''
  return url
}

/**
 * `fetch` under the rules above and the caller's `policy`. Throws `OutboundRefusal` for what the rules refuse,
 * `OutboundFailure` for a timeout, an answer over the cap, a host not found or no connection, and the caller's own
 * signal's reason when it aborts. The answer's body is read in full (at most `maxBytes`) before it is returned.
 */
export function guardedFetch(input: string | URL, init: RequestInit, policy: OutboundPolicy, options: OutboundOptions = {}): Promise<Response> {
  // A span per call out (decision 0033 point 3): the host and the status, never the path or the query.
  return span('outbound', { host: hostOf(input) }, async (current) => {
    try {
      const answer = await fetchGuarded(input, init, policy, options)
      current.set('http.response.status_code', answer.status)
      return answer
    } catch (error) {
      current.fail(error instanceof Error ? error.name : undefined)
      throw error
    }
  }, { kind: 'client' })
}

async function fetchGuarded(input: string | URL, init: RequestInit, policy: OutboundPolicy, options: OutboundOptions): Promise<Response> {
  const maxBytes = options.maxBytes ?? OUTBOUND_MAX_BYTES
  const maxRedirects = options.maxRedirects ?? OUTBOUND_MAX_REDIRECTS
  const redirect = options.redirect ?? 'follow'
  const deadline = AbortSignal.timeout(options.timeoutMs ?? OUTBOUND_TIMEOUT_MS)
  const signal = init.signal ? AbortSignal.any([deadline, init.signal]) : deadline
  let url = parseTarget(input)

  // The caller's headers and body as `fetch` would send them (a content type for form data and the like).
  const prepared = new Request('https://outbound.invalid/', { method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ?? null, duplex: 'half' } as RequestInit)
  let method = prepared.method
  let body: Uint8Array<ArrayBuffer> | null = prepared.body ? new Uint8Array(await prepared.arrayBuffer()) : null
  const headers = new Headers(prepared.headers)
  for (const name of CONNECTION_HEADERS) headers.delete(name)

  try {
    for (let hop = 0; ; hop++) {
      const verdict = policy.check(url, hop)
      if (!verdict.allow) throw new OutboundRefusal(verdict.reason, targetOf(url))
      const address = await checkedAddress(url, verdict.internal === true, options, signal)
      const request: OutboundRequest = { method, headers, body, address, signal }
      const raw = await (options.send ? seamSend(options.send, url, request) : nodeSend(url, request, options))
      const location = raw.headers.get('location')
      if (!REDIRECTS.has(raw.status) || location === null || redirect === 'manual') return await toResponse(raw, method, url, maxBytes)
      raw.discard()
      if (redirect === 'error' || hop >= maxRedirects) throw new OutboundRefusal('redirects', targetOf(url))
      let next: URL
      try {
        next = parseTarget(new URL(location, url))
      } catch (error) {
        throw error instanceof OutboundRefusal ? error : new OutboundRefusal('address', targetOf(url))
      }
      // As `fetch`: 303 becomes a GET (HEAD stays), and so does a POST answered 301 or 302.
      if ((raw.status === 303 && method !== 'HEAD') || ((raw.status === 301 || raw.status === 302) && method === 'POST')) {
        method = 'GET'
        body = null
        for (const name of ['content-type', 'content-encoding', 'content-language', 'content-location']) headers.delete(name)
      }
      if (next.origin !== url.origin) for (const name of CREDENTIAL_HEADERS) headers.delete(name)
      url = next
    }
  } catch (error) {
    if (error instanceof OutboundRefusal) throw error
    if (deadline.aborted) throw new OutboundFailure('timeout', targetOf(url))
    if (init.signal?.aborted) throw init.signal.reason
    if (error instanceof OutboundFailure) throw error
    throw new OutboundFailure('connection', targetOf(url))
  }
}
