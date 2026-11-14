/** A collection's published entries (a collection with a public API); 404 for any other. */
export default defineEventHandler(async (event) => {
  const collection = getRouterParam(event, 'collection', { decode: true }) ?? ''
  const entries = await shade().collection(collection).list({ perPage: 50 }).catch(notFoundAs404)
  return { collection, entries: entries.items.map(entry => ({ id: entry.id, title: entryTitle(entry) })) }
})
