import type { ReactNode } from 'react'
import { Document } from '@/editor/Document'

/** Pages made in SHADE (README: "Pages made in SHADE"), read per request: a publish shows at once. */
export const dynamic = 'force-dynamic'

export default function ShadeLayout({ children }: { children: ReactNode }) {
  return <Document>{children}</Document>
}
