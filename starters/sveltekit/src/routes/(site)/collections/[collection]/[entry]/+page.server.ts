import { error } from '@sveltejs/kit'
import { ShadeApiError } from '@shadestack/sveltekit'
import { entryTitle, shade } from '#lib/shade.ts'
import type { PageServerLoad } from './$types'

/** One published entry, by id or by the collection's slug field: its text and number fields. 404 when there is none. */
export const load: PageServerLoad = async ({ params }) => {
  try {
    const entry = await shade().collection(params.collection).get(params.entry)
    const fields = Object.entries(entry.data).filter((field): field is [string, string | number] => typeof field[1] === 'string' || typeof field[1] === 'number')
    return { collection: params.collection, title: entryTitle(entry), fields }
  } catch (failure) {
    if (failure instanceof ShadeApiError && failure.isNotFound) error(404, 'Not found')
    throw failure
  }
}
