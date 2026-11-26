import type { Component } from 'vue'
import type { CollectionConfig } from '@shadestack/core/collections'

/**
 * What the entry editor tells the core features that plug into it (`EntryEditorPart`): the entry it has open and the
 * two things a part may ask of it. Reactive: it follows the editor.
 */
export interface EntryEditorContext {
  collection: CollectionConfig
  /** The entry's id; null while it is new. */
  entryId: string | null
  /** The language being edited (`?language=en`); null for the default language. */
  language: string | null
  /** Counts up each time the editor shows a version it loaded or saved. */
  shown: number
  /** Saves what was typed first; false when that failed. */
  save: () => Promise<boolean>
  /** Loads the entry again; what was typed is lost. */
  reload: () => Promise<void>
}

/**
 * A core feature's part of the entry editor, declared in its `admin/entry-editor.ts` the way its sidebar entries are in
 * `admin/nav.ts`: the editor (entries) shows every feature's (modules/shade-features.ts) without knowing them, so a
 * feature above entries plugs in where entries may not import it. Each component gets the props `editor`
 * (`EntryEditorContext`) and `state`.
 */
export interface EntryEditorPart {
  /** Runs once in the editor's setup; what it returns (made reactive) is each component's `state`. */
  setup?: (editor: EntryEditorContext) => object
  /** In the header, before Save. */
  header?: Component
  /** Next to Publish. */
  actions?: Component
  /** Above the form. */
  body?: Component
  /**
   * The core feature it belongs to (the folder it is declared in; set by modules/shade-features.ts): left out while an
   * admin has that feature switched off (decision 0004 point 20.5).
   */
  feature?: string
}

/** A feature's parts of the entry editor, typed. */
export const defineEntryEditorParts = (parts: EntryEditorPart[]): EntryEditorPart[] => parts
