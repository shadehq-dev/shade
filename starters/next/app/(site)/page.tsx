import type { Metadata } from 'next'
import { shade } from '@/lib/shade'

/**
 * The home page, written by hand: the site's name and languages from SHADE's settings. With the visual editor
 * (README: "Pages made in SHADE"), delete this file and rename `app/(shade)/[...slug]` to `[[...slug]]`, so the
 * editor's home page shows at `/`.
 */
export async function generateMetadata(): Promise<Metadata> {
  const site = await shade().site()
  return { title: site.settings.siteName }
}

export default async function Home() {
  const site = await shade().site()
  const { siteName, languages } = site.settings
  return (
    <>
      <h1>{siteName}</h1>
      <p>
        This page reads SHADE&apos;s settings. A collection with a public API lists its published entries at
        {' '}
        <code>/collections/&lt;its slug&gt;</code>
        .
      </p>
      <p>
        Languages:
        {[languages.default, ...languages.others].join(', ')}
      </p>
    </>
  )
}
