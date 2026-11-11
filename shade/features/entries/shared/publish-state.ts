/**
 * Where an entry stands in publishing, as its editor's bar shows it (UI review 5d, state machines audit): worked out in
 * one place from what the editor knows, instead of from flags checked one by one in the template.
 * - `new`: not saved yet;
 * - `draft`: saved, never published (or unpublished since);
 * - `published`: live, and nothing newer saved or typed;
 * - `changed`: live, with a newer version saved or changes typed that publishing puts live.
 * Unsaved changes are a separate fact (`dirty`): Save and Publish both act on them.
 */
export type PublishState = 'new' | 'draft' | 'published' | 'changed'

export interface PublishFacts {
  isNew: boolean
  dirty: boolean
  status?: 'draft' | 'published' | null
  hasUnpublishedChanges?: boolean
}

export function publishStateOf(facts: PublishFacts): PublishState {
  if (facts.isNew) return 'new'
  if (facts.status !== 'published') return 'draft'
  return facts.dirty || facts.hasUnpublishedChanges ? 'changed' : 'published'
}

/** The Publish button for a state: its words (a key under `entries.actions`) and whether there is anything to publish. */
export function publishButtonOf(state: PublishState, dirty: boolean): { label: 'publish' | 'publishChanges' | 'published', enabled: boolean } {
  switch (state) {
    case 'new': return { label: 'publish', enabled: dirty }
    case 'draft': return { label: 'publish', enabled: true }
    case 'changed': return { label: 'publishChanges', enabled: true }
    case 'published': return { label: 'published', enabled: false }
  }
}
