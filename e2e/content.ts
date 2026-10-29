/** A tree field's value with one heading of these words (decision 0014), for content the tests save over the API. */
export const headingTree = (words: string) => ({
  version: 2,
  nodes: [{ id: 'title', type: 'element', tag: 'h1', children: [{ id: 'title-text', type: 'text', value: { kind: 'literal', value: { nl: words } } }] }]
})

/** The words of a stored tree's heading (`headingTree`). */
export const headingOf = (content: unknown): string =>
  (content as { nodes: { children: { value: { value: { nl: string } } }[] }[] }).nodes[0]!.children[0]!.value.value.nl
