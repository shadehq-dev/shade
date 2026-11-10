import type { Model } from './model.ts'

/** Title of an entry for audit summaries and messages. */
export function titleOf(model: Model, data: Record<string, unknown>): string {
  const value = model.titleField ? data[model.titleField] : null
  return typeof value === 'string' && value.trim() ? value : model.singleton ? model.config.labels.singular : 'Untitled'
}
