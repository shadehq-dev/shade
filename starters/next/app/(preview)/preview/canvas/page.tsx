import { notFound } from 'next/navigation'
import { ShadeApiError, ShadeTree } from '@shadestack/next'
import { Canvas } from '@/editor/Canvas'
import { adminOrigin, renderPage, site } from '@/editor/shade'

/**
 * The visual editor's canvas (`/preview/canvas?token=…`): the page's draft with every element marked, inside the
 * admin's frame, without its header and footer. The canvas then takes the editor's unsaved tree and has
 * `/preview/canvas/render` render it. proxy.ts answers 400 without a token and gives it its headers.
 */
export default async function CanvasPage({ searchParams }: PageProps<'/preview/canvas'>) {
  const { token } = await searchParams
  if (typeof token !== 'string') notFound()
  const page = await site().canvas(token).catch((error: unknown) => {
    if (error instanceof ShadeApiError && (error.status === 401 || error.status === 404)) notFound()
    throw error
  })
  const { result } = await renderPage(page, { edit: true })
  return (
    <main>
      <ShadeTree result={result} />
      <Canvas adminOrigin={adminOrigin()} />
    </main>
  )
}
