/**
 * Where an entry is edited in the admin (cleanup step 4): a singleton on its own form, any other entry on the
 * collection's form, a website's pages too until the website editor comes (decision 0059 dropped the old page
 * editor). One rule for every screen that links to an entry: releases, reviews, AI changes, media usage, a plugin's
 * turn-off report.
 */
export function useEditorUrl() {
  const { bySlug } = useCollections()
  return (collection: string, id: string): string => {
    const config = bySlug.get(collection)
    if (config?.singleton) return `/collections/${collection}/singleton`
    return `/collections/${collection}/${id}`
  }
}
