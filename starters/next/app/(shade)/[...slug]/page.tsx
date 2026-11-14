import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { shadeNoStore } from '@shadestack/next'
import { Page } from '@/editor/Page'
import { pageAt, renderPage } from '@/editor/shade'

/**
 * Pages made in SHADE's visual editor (the website plugin), at their paths in every language: `/about`, `/en/about`.
 * Part of "Pages made in SHADE" (README). Pages written by hand at the same path win.
 */
export async function generateMetadata({ params }: PageProps<'/[...slug]'>): Promise<Metadata> {
  const page = await pageAt((await params).slug)
  if (!page) return {}
  return {
    title: page.seo.title,
    ...(page.seo.description ? { description: page.seo.description } : {}),
    ...(page.seo.noindex ? { robots: { index: false, follow: false } } : {})
  }
}

export default async function ShadePage({ params }: PageProps<'/[...slug]'>) {
  const page = await pageAt((await params).slug)
  if (!page) notFound()
  const { result } = await renderPage(page)
  // A page holding a part that is the visitor's own (a server island) is never kept in a shared cache.
  await shadeNoStore(result)
  return <Page page={page} result={result} />
}
