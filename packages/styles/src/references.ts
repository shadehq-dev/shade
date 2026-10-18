import type { StyleSheet } from './model'

/*
 * How the styles and the trees meet: elements name classes by id (`@shadecms/tree`'s `classes`) and local styles are
 * keyed by node id. Neither side holds the other, so these checks say what doesn't line up, for the editor to show
 * and for saving to clean up (C3, platform step 6). An element naming a class the styles don't have is harmless: it
 * just gets no styles.
 */

/** What the site's trees use: every class id their elements name and every node id they have. */
export interface StyleUsage {
  classes: Iterable<string>
  nodeIds: Iterable<string>
}

export interface StyleReferences {
  /** Classes elements name that the styles don't define. */
  missingClasses: string[]
  /** Classes the styles define that no element names. */
  unusedClasses: string[]
  /** Local styles for nodes no tree has any more. */
  orphanLocalStyles: string[]
}

/** Compares validated styles with what the site's trees use. Every list is sorted. */
export function styleReferences(styles: StyleSheet, usage: StyleUsage): StyleReferences {
  const used = new Set(usage.classes)
  const nodes = new Set(usage.nodeIds)
  const defined = new Set(styles.classes.map(style => style.id))
  return {
    missingClasses: [...used].filter(id => !defined.has(id)).sort(),
    unusedClasses: [...defined].filter(id => !used.has(id)).sort(),
    orphanLocalStyles: Object.keys(styles.local ?? {}).filter(id => !nodes.has(id)).sort()
  }
}
