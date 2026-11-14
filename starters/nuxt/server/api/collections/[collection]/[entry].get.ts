/** One published entry, by id or by the collection's slug field: its text and number fields. 404 when there is none. */
export default defineEventHandler(async (event) => {
  const collection = getRouterParam(event, 'collection', { decode: true }) ?? ''
  const entry = await shade().collection(collection).get(getRouterParam(event, 'entry', { decode: true }) ?? '').catch(notFoundAs404)
  const fields = Object.entries(entry.data).filter((field): field is [string, string | number] => typeof field[1] === 'string' || typeof field[1] === 'number')
  return { collection, title: entryTitle(entry), fields }
})
