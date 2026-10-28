import type { ComponentLookup } from '@shadestack/tree'
import type { DbOrTx } from '../../../kernel/db'

/*
 * The components a collection's tree fields may hold (decision 0014, editor plan C5): its owner's library, which only
 * the owner knows (the website plugin's components). Without one, every component instance in a tree field is refused
 * (deny by default). A plugin gives one per collection of its own through the manifest's `treeComponents`.
 */

/** Reads the library at the moment of a save: what each component name is, as `validateTree` checks an instance. */
export type TreeComponents = (db: DbOrTx) => Promise<ComponentLookup>

const providers = new Map<string, TreeComponents>()

/** Gives `collection`'s tree fields their components (the plugin loader, from a manifest's `treeComponents`). */
export function registerTreeComponents(collection: string, components: TreeComponents): void {
  providers.set(collection, components)
}

/** Forgets the components of a collection (the plugin loader's reset). */
export function unregisterTreeComponents(collection: string): void {
  providers.delete(collection)
}

/** The components `collection`'s tree fields may hold now, or undefined for none. */
export async function treeComponentsOf(db: DbOrTx, collection: string): Promise<ComponentLookup | undefined> {
  const provider = providers.get(collection)
  return provider ? provider(db) : undefined
}
