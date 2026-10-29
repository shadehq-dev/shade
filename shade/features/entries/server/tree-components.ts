import type { ComponentLookup, InteractionInfo } from '@shadestack/tree'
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

/*
 * Raw HTML embeds in a collection's tree fields (editor plan rule 1: a separate permission). Its owner names the action
 * whoever adds or changes one needs, through the manifest's `treeEmbeds`; someone without it may still save the entry
 * with its embeds exactly as they were. Without an action, every embed is refused.
 */
const embedActions = new Map<string, string>()

/** Lets `collection`'s tree fields hold embeds for whoever may do `action` (the plugin loader, from `treeEmbeds`). */
export function registerTreeEmbeds(collection: string, action: string): void {
  embedActions.set(collection, action)
}

/** Forgets the embed action of a collection (the plugin loader's reset). */
export function unregisterTreeEmbeds(collection: string): void {
  embedActions.delete(collection)
}

/** The action that adds or changes embeds in `collection`'s tree fields, or undefined when they hold none. */
export function treeEmbedsActionOf(collection: string): string | undefined {
  return embedActions.get(collection)
}

/*
 * Who may change what in a collection's tree fields (editor plan C6, decision 0022): its owner names the action of a
 * designer (anything, locks included) and of a builder (components from the library), through the manifest's
 * `treeRoles`; anyone else who may save the entry is a content editor (texts, media and properties). Without them,
 * whoever may save the entry may change anything, as before.
 */
export interface TreeRoleActions {
  design: string
  build: string
}

const roleActions = new Map<string, TreeRoleActions>()

/** Gives `collection`'s tree fields their roles' actions (the plugin loader, from `treeRoles`). */
export function registerTreeRoles(collection: string, actions: TreeRoleActions): void {
  roleActions.set(collection, actions)
}

/** Forgets the roles of a collection (the plugin loader's reset). */
export function unregisterTreeRoles(collection: string): void {
  roleActions.delete(collection)
}

/** The actions of a designer and a builder in `collection`'s tree fields, or undefined when it has no roles. */
export function treeRolesOf(collection: string): TreeRoleActions | undefined {
  return roleActions.get(collection)
}

/*
 * The interactions a collection's tree fields may play (decision 0015, editor plan C7): an island's `playInteraction`
 * names one of the entry's own, which only the collection's owner keeps (the website plugin's interactions, by the
 * entry's id). Without it, every `playInteraction` is refused.
 */

/** What `playInteraction` in the trees of entry `entryId` (null: one being created) may name, and how long each runs. */
export type TreeInteractions = (db: DbOrTx, entryId: string | null) => Promise<(id: string) => false | InteractionInfo>

const interactionProviders = new Map<string, TreeInteractions>()

/** Gives `collection`'s tree fields their interactions (the plugin loader, from `treeInteractions`). */
export function registerTreeInteractions(collection: string, interactions: TreeInteractions): void {
  interactionProviders.set(collection, interactions)
}

/** Forgets the interactions of a collection (the plugin loader's reset). */
export function unregisterTreeInteractions(collection: string): void {
  interactionProviders.delete(collection)
}

/** What the trees of entry `entryId` of `collection` may play now, or undefined when the collection has none. */
export async function treeInteractionsOf(db: DbOrTx, collection: string, entryId: string | null): Promise<((id: string) => false | InteractionInfo) | undefined> {
  const provider = interactionProviders.get(collection)
  return provider ? provider(db, entryId) : undefined
}
