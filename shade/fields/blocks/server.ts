import { getBlock } from '../../blocks/registry'
import type { FieldDescriptor } from '../../features/entries/shared/fields'
import { IMAGES } from '../image/server'
import type { ServerFieldType } from '../server-types'

/** A block tree in one jsonb column; references are found anywhere inside it. */
export const blocksServer: ServerFieldType = {
  toColumns: (_field, value, { prop }) => ({ [prop()]: value ?? [] }),
  fromColumns: (_field, row, { prop }) => row[prop()] ?? [],
  references: (_field, value, path, found) => {
    for (const ref of findMediaReferences(value)) {
      // The block field that holds it decides what it may be: an image field an image, a file field its `accept`.
      const field = blockFieldAt(value, ref.location)
      const accept = field?.kind === 'image' ? IMAGES : field?.kind === 'file' ? (field as { accept?: readonly string[] }).accept : undefined
      found.media.push({ id: ref.mediaId, path: `${path}.${ref.location}`, image: field?.kind !== 'file', ...(accept ? { accept } : {}) })
    }
    for (const link of findEntryLinks(value)) found.links.push({ collection: link.collection, id: link.id, path: `${path}.${link.location}` })
  },
  // Media and entries by their id in the JSON (ids are unique uuids).
  referrer: () => ({ json: true })
}

/**
 * The block settings field at a media reference's location in a tree (`0.children.1.props.items.2.image`): the
 * block's own field, through groups and repeaters. Null when the location is not a known block field.
 */
export function blockFieldAt(tree: unknown, location: string): FieldDescriptor | null {
  const segments = location.split('.')
  let node: unknown = tree
  for (let at = 0; at < segments.length; at++) {
    const segment = segments[at]!
    if (Array.isArray(node)) node = node[Number(segment)]
    else if (segment === 'children') node = (node as { children?: unknown } | null)?.children
    else if (segment === 'props') return fieldIn(getBlock(String((node as { type?: unknown } | null)?.type))?.fields ?? [], segments.slice(at + 1))
    else return null
  }
  return null
}

function fieldIn(fields: readonly FieldDescriptor[], segments: string[]): FieldDescriptor | null {
  const field = fields.find(candidate => candidate.name === segments[0])
  if (!field) return null
  const rest = segments.slice(1)
  if (!rest.length) return field
  const nested = (field as { fields?: readonly FieldDescriptor[] }).fields
  if (!nested) return null
  // A repeater's next segment is the item's index.
  return field.kind === 'repeater' ? fieldIn(nested, rest.slice(1)) : fieldIn(nested, rest)
}

/** Every `{ kind: 'entry', collection, id }` link anywhere in a JSON value (block trees), with its dotted location. */
export function findEntryLinks(value: unknown, location = ''): { collection: string, id: string, location: string }[] {
  const out: { collection: string, id: string, location: string }[] = []
  const visit = (node: unknown, at: string) => {
    if (Array.isArray(node)) {
      node.forEach((item, index) => visit(item, at ? `${at}.${index}` : String(index)))
    } else if (node && typeof node === 'object') {
      const record = node as Record<string, unknown>
      if (record.kind === 'entry' && typeof record.collection === 'string' && typeof record.id === 'string') out.push({ collection: record.collection, id: record.id, location: at })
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
