import type { ServiceContext } from '../../../kernel/context.ts'
import { createRegistry } from '../../../kernel/registry.ts'

/*
 * Version sets a preview link can show (E4 point 4; experimental): what a plugin would publish together (a release's
 * items), read at every read of the link as its maker. A trusted plugin gives them through its manifest's
 * `previewSets`; core's own parts register theirs here under `core:<name>` (plugin names have no colon).
 */

/** One entry of a set: the version it would publish (null: its latest), or that it would take the entry off. */
export interface PreviewSetItem {
  collection: string
  id: string
  action: 'publish' | 'unpublish'
  versionId: string | null
}

/** A set as its owner gives it: a name to show, and its items. */
export interface PreviewSet {
  name: string
  items: PreviewSetItem[]
}

/**
 * The manifest's `previewSets` (experimental): the set a subject names (a release's id), run as the link's maker in the
 * plugin's context, so the plugin checks its own read action; null when it is gone (the link then shows nothing).
 */
export type PreviewSets = (ctx: ServiceContext, subject: string) => Promise<PreviewSet | null>

const owners = createRegistry<PreviewSets>('preview sets of')

/** Core's own owner names start with `core:`: a plugin's never has a colon. */
export const isCoreOwner = (owner: string) => owner.startsWith('core:')

export function registerPreviewSets(owner: string, sets: PreviewSets): void {
  owners.register(owner, sets)
}

export function unregisterPreviewSets(names: readonly string[]): void {
  for (const name of names) owners.unregister(name)
}

export function previewSetsOf(owner: string): PreviewSets | undefined {
  return owners.get(owner)
}
