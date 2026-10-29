import { pageInteractionNodes, readPageInteractions } from '@shadestack/interactions'

/**
 * The nodes a published page's interactions start from or animate (`PublishedPage['interactions']`, editor plan C7),
 * by tree id, then node id: `resolvePage`'s `interactionNodes`. None for a page without any, or a copy that doesn't
 * read as interactions (then `ShadeTree` writes none either).
 */
export function interactionNodes(published: unknown): Record<string, Record<string, true>> {
  if (!published) return {}
  try {
    return pageInteractionNodes(readPageInteractions(published))
  } catch {
    return {}
  }
}
