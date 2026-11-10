import type { RenderedPage } from './render.ts'
import type { Reporter } from './report.ts'
import type { Language } from './text.ts'

/** What every rule reads: the rendered page, where to report, and the languages to check in. */
export interface RuleContext {
  page: RenderedPage
  reporter: Reporter
  languages: readonly Language[]
}

/** `<h2>` for messages. */
export const show = (tag: string): string => `<${tag}>`
