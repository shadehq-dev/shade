import { notFound } from 'next/navigation'
import { readPreview } from '@shadestack/next'
import { Page } from '@/editor/Page'
import { renderPage, site } from '@/editor/shade'

/**
 * The editor's Preview: a page's saved draft at `/preview?token=…` (a signed token of ten minutes, checked by SHADE).
 * proxy.ts answers 400 without a token and gives the page its headers and policy; an expired link is the 404 of
 * `not-found.tsx` (Next has no way for a page to answer 401).
 */
export default async function Preview({ searchParams }: PageProps<'/preview'>) {
  const preview = await readPreview(site(), (await searchParams).token)
  if (!('page' in preview)) notFound()
  const { result } = await renderPage(preview.page)
  return <Page page={preview.page} result={result} />
}
