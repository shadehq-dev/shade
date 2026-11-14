import { error } from '@sveltejs/kit'
import { ShadeApiError } from '@shadestack/sveltekit'
import { entryTitle, shade } from '#lib/shade.ts'
import type { PageServerLoad } from './$types'

/** A collection's published entries (a collection with a public API); 404 for any other. */
export const load: PageServerLoad = async ({ params }) => {
  try {
    const entries = await shade().collection(params.collection).list({ perPage: 50 })
    return { collection: params.collection, entries: entries.items.map(entry => ({ id: entry.id, title: entryTitle(entry) })) }
  } catch (failure) {
    if (failure instanceof ShadeApiError && failure.isNotFound) error(404, 'Not found')
    throw failure
  }
}
