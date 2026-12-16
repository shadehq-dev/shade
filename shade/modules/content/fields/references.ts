/*
 * References in stored values (trees, layout, SEO): links to entries and media library items, wherever they stand in
 * the JSON, with a dotted location for each. A json field's references are found with these (`json/server.ts`), and
 * so are a website page's media and links when it is read (the website module).
 */

/**
 * Calls `visit` for every object anywhere in a JSON value, in document order, with its dotted location
 * (`nodes.0.attributes.src.value`; `start` before it). Iterative, with its own stack, so a deeply nested value (an
 * unchecked input) can't make it throw.
 */
export function walkJson(value: unknown, visit: (record: Record<string, unknown>, location: string) => void, start = ''): void {
  const stack: [unknown, string][] = [[value, start]]
  while (stack.length) {
    const [node, at] = stack.pop()!
    const children: [unknown, string][] = []
    if (Array.isArray(node)) {
      node.forEach((item, index) => children.push([item, at ? `${at}.${index}` : String(index)]))
    } else if (node && typeof node === 'object') {
      const record = node as Record<string, unknown>
      visit(record, at)
      for (const [key, child] of Object.entries(record)) children.push([child, at ? `${at}.${key}` : key])
    }
    for (let index = children.length - 1; index >= 0; index--) stack.push(children[index]!)
  }
}

/** Every `{ kind: 'entry', collection, id }` link anywhere in a JSON value (trees), with its dotted location. */
export function findEntryLinks(value: unknown, location = ''): { collection: string, id: string, location: string }[] {
  const out: { collection: string, id: string, location: string }[] = []
  walkJson(value, (record, at) => {
    if (record.kind === 'entry' && typeof record.collection === 'string' && typeof record.id === 'string') out.push({ collection: record.collection, id: record.id, location: at })
  }, location)
  return out
}

/**
 * Collects every `mediaId` referenced anywhere in a JSON value (trees, layout, SEO),
 * with a dotted location for each (`nodes.0.attributes.src.value`).
 */
export function findMediaReferences(value: unknown): { mediaId: string, location: string }[] {
  const out: { mediaId: string, location: string }[] = []
  walkJson(value, (record, at) => {
    if (typeof record.mediaId === 'string') out.push({ mediaId: record.mediaId, location: at })
  })
  return out
}
