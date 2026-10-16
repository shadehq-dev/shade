/**
 * Where an entry is edited in the admin (cleanup step 4): a collection with `admin.editor: 'visual'` (pages) opens in
 * the visual editor, a singleton on its own form, any other entry on the collection's form. One rule for every screen
 * that links to an entry: releases, reviews, AI changes, media usage, a plugin's turn-off report.
 */
export function useEditorUrl() {
  const { bySlug } = useCollections()
  return (collection: string, id: string): string => {
    const config = bySlug.get(collection)
    if (config?.admin?.editor === 'visual') return `/pages/${id}`
    if (config?.singleton) return `/collections/${collection}/singleton`
    return `/collections/${collection}/${id}`
  }
}
