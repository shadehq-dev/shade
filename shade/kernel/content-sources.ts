import * as z from 'zod'

/*
 * Outside hosts a plugin's screens or site parts load from (an embedded map, a video player): added to the
 * Content-Security-Policy of the admin or the site, which otherwise only allow SHADE's own origins (known issue 2.5).
 * Browser-safe: the site reads them from its pages (integrations/content-security.ts).
 */

/** The kinds of content a source may be added for, by the CSP directive they extend (`img` → `img-src`). */
export const CONTENT_SOURCE_KINDS = ['img', 'media', 'frame', 'connect', 'script', 'style', 'font'] as const
export type ContentSourceKind = (typeof CONTENT_SOURCE_KINDS)[number]

/**
 * One outside host: `https://` and a host name, optionally a port or a leading `*.` for its subdomains. No paths,
 * no `http:`, no bare `*` and no keywords (`'unsafe-inline'`), so a source can only ever widen the policy by one host.
 */
export const ContentSource = z.string().max(200).regex(/^https:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?$/)

export const ContentSources = z.partialRecord(z.enum(CONTENT_SOURCE_KINDS), z.array(ContentSource).max(20))
export type ContentSources = z.infer<typeof ContentSources>

/** Several plugins' sources as one, without duplicates. */
export function mergeContentSources(all: readonly (ContentSources | undefined)[]): ContentSources {
  const merged: ContentSources = {}
  for (const sources of all) {
    for (const kind of CONTENT_SOURCE_KINDS) {
      if (sources?.[kind]?.length) merged[kind] = [...new Set([...merged[kind] ?? [], ...sources[kind]])]
    }
  }
  return merged
}

/**
 * The policy's directives extended with `sources`: `img` adds to `img-src`, and so on. A directive the policy leaves
 * to `default-src` is added as `'self'` plus the sources. Sources that are not valid are skipped.
 */
export function withContentSources(directives: [string, ...string[]][], sources: ContentSources): [string, ...string[]][] {
  const valid = (kind: ContentSourceKind) => (sources[kind] ?? []).filter(source => ContentSource.safeParse(source).success)
  const out = directives.map(([name, ...values]): [string, ...string[]] => {
    const kind = CONTENT_SOURCE_KINDS.find(candidate => `${candidate}-src` === name)
    return [name, ...values, ...(kind ? valid(kind) : [])]
  })
  for (const kind of CONTENT_SOURCE_KINDS) {
    if (valid(kind).length && !directives.some(([name]) => name === `${kind}-src`)) out.push([`${kind}-src`, '\'self\'', ...valid(kind)])
  }
  return out
}
