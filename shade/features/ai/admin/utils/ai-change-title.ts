import type { AiChange } from '../../../../modules/delivery/content-delivery/shared/index.ts'

/**
 * What to call a change in the admin. A singleton has no title of its own, so the server marks the change
 * (`titleFromLabel`) and the collection's label stands in; the admin shows that label in its own language, as it does
 * everywhere else, which the server's plain English one cannot.
 */
export function aiChangeTitle(change: Pick<AiChange, 'title' | 'titleFromLabel'>, collectionLabel: string | undefined): string {
  return change.titleFromLabel && collectionLabel ? collectionLabel : change.title
}
