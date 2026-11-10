import { localStyleNodes } from './cascade.ts'
import type { StyleSheet } from './model.ts'

/*
 * How the styles and the trees meet: elements name classes by id (`@shadestack/tree`'s `classes`) and local styles are
 * keyed by tree id and node id. Neither side holds the other, so these checks say what doesn't line up, for the editor
 * to show and for saving to clean up (C3, platform step 7). An element naming a class the styles don't have is
 * harmless: it just gets no styles. Saving a tree removes the local styles of its nodes that are gone
 * (`orphanLocalStyles`) in the same transaction, so a node given a removed node's id never brings its styles back
 * (decision 0015).
 */

/** What the site's trees use: every class id their elements name, and every tree's node ids. */
export interface StyleUsage {
  classes: Iterable<string>
  trees: Iterable<{ treeId: string, nodeIds: Iterable<string> }>
}

export interface StyleReferences {
  /** Classes elements name that the styles don't define. */
  missingClasses: string[]
  /** Classes the styles define that no element names. */
  unusedClasses: string[]
  /** Local styles for nodes their tree no longer has (or of a tree that is gone), by tree id and node id. */
  orphanLocalStyles: { treeId: string, nodeId: string }[]
}

/** Compares validated styles with what the site's trees use. Every list is sorted. */
export function styleReferences(styles: StyleSheet, usage: StyleUsage): StyleReferences {
  const used = new Set(usage.classes)
  const nodes = new Map<string, Set<string>>()
  for (const tree of usage.trees) {
    const ids = nodes.get(tree.treeId) ?? new Set<string>()
    for (const id of tree.nodeIds) ids.add(id)
    nodes.set(tree.treeId, ids)
  }
  const defined = new Set(styles.classes.map(style => style.id))
  return {
    missingClasses: [...used].filter(id => !defined.has(id)).sort(),
    unusedClasses: [...defined].filter(id => !used.has(id)).sort(),
    orphanLocalStyles: localStyleNodes(styles).filter(({ treeId, nodeId }) => !nodes.get(treeId)?.has(nodeId))
  }
}
