import { ShadeApiError } from '@shadestack/next'
import { notFound } from 'next/navigation'
import { entryTitle, shade } from '@/lib/shade'

/** One published entry, by id or by the collection's slug field: its text and number fields. 404 when there is none. */
export default async function Entry({ params }: PageProps<'/collections/[collection]/[entry]'>) {
  const { collection, entry: id } = await params
  const slug = decodeURIComponent(collection)
  const entry = await shade().collection(slug).get(decodeURIComponent(id)).catch((error: unknown) => {
    if (error instanceof ShadeApiError && error.isNotFound) notFound()
    throw error
  })
  const fields = Object.entries(entry.data).filter((field): field is [string, string | number] => typeof field[1] === 'string' || typeof field[1] === 'number')
  return (
    <>
      <h1>{entryTitle(entry)}</h1>
      <dl>
        {fields.map(([name, value]) => [<dt key={`${name}-name`}>{name}</dt>, <dd key={`${name}-value`}>{value}</dd>])}
      </dl>
      <p>
        <a href={`/collections/${encodeURIComponent(slug)}`}>
          All of
          {slug}
        </a>
      </p>
    </>
  )
}
