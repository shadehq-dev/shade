import { hasMainHeading, mergeInteractions, type PublishedPage } from '@shadestack/client/render'
import { ShadeTree, type RenderResult } from '@shadestack/next'
import { renderLayout } from './shade.ts'

/** A page made in SHADE: its header, the page, its footer, and their interactions. */
export async function Page({ page, result }: { page: PublishedPage, result: RenderResult }) {
  const { header, footer } = await renderLayout(page)
  const interactions = mergeInteractions(header?.interactions, page.interactions, footer?.interactions)
  return (
    <>
      {header && <ShadeTree result={header.result} />}
      <main id="content">
        {/* One h1 per page: a page without its own gets its title, for screen readers. */}
        {!hasMainHeading(page.tree) && <h1 className="shade-visually-hidden">{page.title}</h1>}
        <ShadeTree result={result} interactions={interactions} />
      </main>
      {footer && <ShadeTree result={footer.result} />}
    </>
  )
}
