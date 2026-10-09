import { MEDIA_TARGET, type ServerFieldType } from '../server-types'

/** A block tree in one jsonb column; references are found anywhere inside it. */
export const blocksServer: ServerFieldType = {
  toColumns: (_field, value, { prop }) => ({ [prop()]: value ?? [] }),
  fromColumns: (_field, row, { prop }) => row[prop()] ?? [],
  references: (_field, value, path, found) => {
    for (const ref of findMediaReferences(value)) found.media.push({ id: ref.mediaId, path: `${path}.${ref.location}`, image: true })
    for (const link of findPageLinks(value)) found.pages.push({ id: link.pageId, path: `${path}.${link.location}` })
  },
  referrer: (_field, target) => target === 'pages' || target === MEDIA_TARGET ? { json: true } : null
}

/** Every `{ kind: 'page', pageId }` link anywhere in a JSON value (block trees), with its dotted location. */
export function findPageLinks(value: unknown, location = ''): { pageId: string, location: string }[] {
  const out: { pageId: string, location: string }[] = []
  const visit = (node: unknown, at: string) => {
    if (Array.isArray(node)) {
      node.forEach((item, index) => visit(item, at ? `${at}.${index}` : String(index)))
    } else if (node && typeof node === 'object') {
      const record = node as Record<string, unknown>
      if (record.kind === 'page' && typeof record.pageId === 'string') out.push({ pageId: record.pageId, location: at })
      for (const [key, child] of Object.entries(record)) visit(child, at ? `${at}.${key}` : key)
    }
  }
  visit(value, location)
  return out
}

/**
 * Collects every `mediaId` referenced anywhere in a JSON value (block trees, layout, SEO),
 * with a dotted location for each (`0.props.image`, `2.props.items.1.image`).
 */
export function findMediaReferences(value: unknown): { mediaId: string, location: string }[] {
  const out: { mediaId: string, location: string }[] = []
  const visit = (node: unknown, location: string) => {
    if (Array.isArray(node)) {
      node.forEach((item, index) => visit(item, location ? `${location}.${index}` : String(index)))
    } else if (node && typeof node === 'object') {
      const record = node as Record<string, unknown>
      if (typeof record.mediaId === 'string') out.push({ mediaId: record.mediaId, location })
      for (const [key, child] of Object.entries(record)) {
        if (key !== 'mediaId') visit(child, location ? `${location}.${key}` : key)
      }
    }
  }
  visit(value, '')
  return out
}
