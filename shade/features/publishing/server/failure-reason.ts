import { isShadeError } from '../../../kernel/errors.ts'

/**
 * Why a publish failed, in one line: the service's message and, for validation, the issues. Cut at 500 characters; the
 * columns that keep it (`releases.error`, `scheduled_publications.error`) are `text`, so the limit is only for reading.
 */
export function reasonOf(error: unknown): string {
  if (isShadeError(error)) {
    const issues = error.issues?.map(issue => issue.message).filter(Boolean) ?? []
    return [error.message, ...issues].join(' ').slice(0, 500)
  }
  return 'Publishing failed'
}
