import { ShadeApiError } from '@shadestack/next'
import { notFound } from 'next/navigation'
import { entryTitle, shade } from '@/lib/shade'

/** A collection's published entries (a collection with a public API); 404 for any other. */
export default async function Collection({ params }: PageProps<'/collections/[collection]'>) {
  const { collection } = await params
  const slug = decodeURIComponent(collection)
  const entries = await shade().collection(slug).list({ perPage: 50 }).catch((error: unknown) => {
    if (error instanceof ShadeApiError && error.isNotFound) notFound()
    throw error
  })
  return (
    <>
      <h1>{slug}</h1>
      {entries.items.length === 0
        ? <p>Nothing published yet.</p>
        : (
            <ul>
              {entries.items.map(entry => (
                <li key={entry.id}><a href={`/collections/${encodeURIComponent(slug)}/${encodeURIComponent(entry.id)}`}>{entryTitle(entry)}</a></li>
              ))}
            </ul>
          )}
    </>
  )
}
