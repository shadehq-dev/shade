import type { CollectionConfig } from '@shadestack/core/collections'

/**
 * The admin path of an entry's editor: the collection's own (`admin.editorRoute`, where `:id` stands for the entry's
 * id), else a singleton's form, else the collection's form for any other entry.
 */
export function editorPath(config: Pick<CollectionConfig, 'singleton' | 'admin'> | undefined, collection: string, id: string): string {
  const own = config?.admin?.editorRoute
  if (own) return own.replace(':id', encodeURIComponent(id))
  if (config?.singleton) return `/collections/${collection}/singleton`
  return `/collections/${collection}/${id}`
}

/**
 * Where an entry is edited in the admin (cleanup step 4): one rule for every screen that links to an entry: AI
 * changes, the dashboard, media usage, a plugin's turn-off report.
 */
export function useEditorUrl() {
  const { bySlug } = useCollections()
  return (collection: string, id: string): string => editorPath(bySlug.get(collection), collection, id)
}
