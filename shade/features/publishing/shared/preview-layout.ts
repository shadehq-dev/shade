import * as z from 'zod'
import { FooterContent, NavigationContent } from '../../layout/shared/layout'

/** What the preview bridge posts to `/preview/layout` (decision 0008): the token and the unsaved layout. */
export const PreviewLayoutBody = z.object({
  token: z.string().min(1).max(2000),
  navigation: NavigationContent.optional(),
  footer: FooterContent.optional()
})
export type PreviewLayoutBody = z.infer<typeof PreviewLayoutBody>

/** Asking for the layout editors' preview link: the language being edited (the default when left out). */
export const LayoutPreviewInput = z.object({ locale: z.string().max(10).optional() })
export type LayoutPreviewInput = z.infer<typeof LayoutPreviewInput>
