/** A node tree with one heading of these words (decision 0015), for the content the tests save over the API (the entry-probe pages' json field). */
export const headingTree = (words: string) => ({
  version: 2,
  nodes: [{ id: 'title', type: 'element', tag: 'h1', children: [{ id: 'title-text', type: 'text', value: { kind: 'literal', value: { nl: words } } }] }]
})

/** The words of a stored tree's heading (`headingTree`). */
export const headingOf = (content: unknown): string =>
  (content as { nodes: { children: { value: { value: { nl: string } } }[] }[] }).nodes[0]!.children[0]!.value.value.nl
