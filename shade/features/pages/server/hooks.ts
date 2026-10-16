// The hooks this part fires (decision 0048: the part that fires a hook declares it on the kernel's
// `HookPayloads`). Types only; loaded by its service and by `exports/plugin-slots.ts`.
import type { Page, PageVersion } from '../shared/pages'

declare module '../../../platform/hooks' {
  /** Page-specific conveniences, fired by the pages service in addition to the entry hooks. */
  interface HookPayloads {
    /** A new page version was saved (saveDraft, restore, createPage). */
    onPageSave: { page: Page, version: PageVersion }
    onPublish: { page: Page, version: PageVersion }
    onUnpublish: { page: Page }
    onPageDelete: { pageId: string, slug: string, title: string }
  }
}
