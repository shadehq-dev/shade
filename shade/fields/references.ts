/*
 * References in stored values (trees, layout, SEO): links to entries and media library items, wherever they stand in
 * the JSON, with a dotted location for each. A tree field's references are found with these (`tree/server.ts`), and
 * so are a website page's media and links when it is read (the website plugin).
 */

/** Every `{ kind: 'entry', collection, id }` link anywhere in a JSON value (trees), with its dotted location. */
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
 * Collects every `mediaId` referenced anywhere in a JSON value (trees, layout, SEO),
 * with a dotted location for each (`nodes.0.attributes.src.value`).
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
