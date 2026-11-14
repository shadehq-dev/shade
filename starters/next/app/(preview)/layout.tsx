import type { ReactNode } from 'react'
import { shadePreviewNonce } from '@shadestack/next'
import { Document } from '@/editor/Document'

/**
 * The editor's preview and canvas, with a root layout of their own so reading the preview's nonce leaves the other
 * pages alone. Part of "Pages made in SHADE" (README).
 */
export const dynamic = 'force-dynamic'
export const metadata = { robots: { index: false, follow: false } }

export default async function PreviewLayout({ children }: { children: ReactNode }) {
  return <Document nonce={await shadePreviewNonce()}>{children}</Document>
}
