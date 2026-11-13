import { DEFER_ATTRIBUTE, SERVER_ISLAND_TOKEN_LIMIT } from './defer.ts'
import type { ResolvedNode, ServerIslandPayload } from './resolved.ts'
import { serverIslandPayload, type RenderIssue, type RenderResult } from './resolve.ts'

/*
 * A deferred server island's payload sealed into its placeholder (decision 0017), for frameworks that render a static
 * page without Astro's `server:defer`: the site's own route opens it per request and renders it for the visitor asking.
 * The payload holds what only some visitors may see (both branches of a condition on the visitor), so it is sealed,
 * not only signed: AES-256-GCM (authenticated: a payload changed in the browser is refused, and none can be read
 * there), a key derived from the site's secret with HKDF-SHA-256, a fresh 12-byte IV for each seal. A seal carries
 * when it was made and opens for a year (`SERVER_ISLAND_MAX_AGE`; Dimitri, 13 November 2026): a token taken from a page stops working, and an
 * island an editor changed renders only as its newer build seals it. Web Crypto only, so it runs wherever the
 * frameworks' servers do. Server only: never in the islands' entry.
 */

/** The fewest characters a site's island secret (`SHADE_ISLAND_SECRET`) has. */
export const MIN_ISLAND_SECRET = 32

const encoder = new TextEncoder()
/** What the sealed payload is bound to: a payload sealed for something else can't be opened as an island's. */
const PURPOSE = encoder.encode('shade-server-island-v1')
const IV_BYTES = 12

/** How long a sealed payload opens, in milliseconds: a year, so a static page must be built again within that. */
export const SERVER_ISLAND_MAX_AGE = 365 * 86_400_000
/** How far ahead of this server's clock a seal may be dated (another server's clock). */
const CLOCK_SKEW = 5 * 60_000

/** Derived keys by secret (a site has one; a few at most while it rotates). */
const KEYS = new Map<string, Promise<CryptoKey>>()

function keyFor(secret: string): Promise<CryptoKey> {
  if (secret.length < MIN_ISLAND_SECRET) throw new Error(`The island secret must be at least ${MIN_ISLAND_SECRET} characters`)
  let key = KEYS.get(secret)
  if (!key) {
    if (KEYS.size >= 8) KEYS.clear()
    key = crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveKey']).then(base => crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: encoder.encode('shade-server-island'), info: PURPOSE },
      base,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    ))
    KEYS.set(secret, key)
  }
  return key
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[\w-]+$/.test(text)) return null
  try {
    const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4))
    return Uint8Array.from(binary, char => char.charCodeAt(0))
  } catch {
    return null
  }
}

/** A payload sealed with `secret`, with when it was sealed: base64url of the IV and the ciphertext with its tag. */
export async function sealServerIsland(payload: ServerIslandPayload, secret: string): Promise<string> {
  const key = await keyFor(secret)
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: PURPOSE }, key, encoder.encode(JSON.stringify({ sealedAt: Date.now(), payload }))))
  const out = new Uint8Array(IV_BYTES + sealed.length)
  out.set(iv)
  out.set(sealed, IV_BYTES)
  return toBase64Url(out)
}

const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string')
const isTranslations = (value: unknown): boolean => typeof value === 'object' && value !== null && !Array.isArray(value) && Object.values(value).every(item => typeof item === 'string')

/** What an opened payload must look like (it was sealed by this code, so this only guards against a mistake). */
function isPayload(value: unknown): value is ServerIslandPayload {
  if (typeof value !== 'object' || value === null) return false
  const payload = value as Record<string, unknown>
  return typeof payload.key === 'string'
    && Array.isArray(payload.template)
    && isStrings(payload.visitorFields)
    && typeof payload.locale === 'string'
    && (payload.timeZone === undefined || typeof payload.timeZone === 'string')
    && (payload.translations === undefined || isTranslations(payload.translations))
}

/**
 * The payload `token` holds, or null for anything else: a token changed, cut or made up, one longer than
 * `SERVER_ISLAND_TOKEN_LIMIT`, one sealed with another secret, or one sealed more than `maxAge` milliseconds ago
 * (`SERVER_ISLAND_MAX_AGE`) or dated ahead. Never throws for a token; throws for a short secret.
 */
export async function openServerIsland(token: string, secret: string, maxAge = SERVER_ISLAND_MAX_AGE): Promise<ServerIslandPayload | null> {
  const key = await keyFor(secret)
  if (token.length > SERVER_ISLAND_TOKEN_LIMIT) return null
  const bytes = fromBase64Url(token)
  if (!bytes || bytes.length <= IV_BYTES + 16) return null
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, IV_BYTES), additionalData: PURPOSE }, key, bytes.subarray(IV_BYTES))
    const sealed: unknown = JSON.parse(new TextDecoder().decode(plain))
    if (typeof sealed !== 'object' || sealed === null) return null
    const { sealedAt, payload } = sealed as { sealedAt?: unknown, payload?: unknown }
    const age = typeof sealedAt === 'number' ? Date.now() - sealedAt : Number.NaN
    if (!(age <= maxAge && age >= -CLOCK_SKEW)) return null
    return isPayload(payload) ? payload : null
  } catch {
    return null
  }
}

/**
 * A copy of `result` whose deferred server islands (`serverIslands: 'defer'`) carry their payload sealed with `secret`
 * in `data-shade-defer`, for a framework that renders the page ahead of time and the island per request on the site's
 * own route (`SERVER_ISLAND_ROUTE`). Pass the result `resolvePage` gave (its payloads are read from it, never from a
 * copy). The copy holds no payload anyone can read, so it may go through a framework's page data. An island whose
 * sealed payload would pass `SERVER_ISLAND_TOKEN_LIMIT` stays a placeholder for nobody, with a `too-large` issue.
 */
export async function sealServerIslands(result: RenderResult, secret: string): Promise<RenderResult> {
  const issues: RenderIssue[] = [...result.issues]
  const seal = async (nodes: readonly ResolvedNode[]): Promise<ResolvedNode[]> => Promise.all(nodes.map(async (node): Promise<ResolvedNode> => {
    switch (node.kind) {
      case 'server-island': {
        if (node.children) return { ...node, children: await seal(node.children) }
        const payload = serverIslandPayload(result, node.key)
        if (!payload) return node
        const token = await sealServerIsland(payload, secret)
        if (token.length > SERVER_ISLAND_TOKEN_LIMIT) {
          issues.push({ code: 'too-large', island: node.key, reason: `A deferred server island's sealed payload is over ${SERVER_ISLAND_TOKEN_LIMIT} characters` })
          return node
        }
        return { ...node, attributes: { ...node.attributes, [DEFER_ATTRIBUTE]: token } }
      }
      case 'element':
        return { ...node, children: await seal(node.children) }
      case 'code':
        return { ...node, slots: Object.fromEntries(await Promise.all(Object.entries(node.slots).map(async ([name, slot]) => [name, await seal(slot)] as const))) }
      default:
        return node
    }
  }))
  // Checked first: a site without its secret learns it from the build, not from a page that renders for nobody.
  await keyFor(secret)
  const nodes = await seal(result.nodes)
  return { ...result, nodes, issues }
}
