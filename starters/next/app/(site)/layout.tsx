import type { ReactNode } from 'react'

// Every page reads SHADE per request, so a publish shows at once and a build needs no SHADE.
export const dynamic = 'force-dynamic'

/** The shell of the pages written by hand. Replace it with the site's own. */
export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <main>{children}</main>
      </body>
    </html>
  )
}
