import type { ReactNode } from 'react'
import { fontFacesCss, MODE_SCRIPT, startingMode, themeToCss } from '@shadestack/client/render'
import { site, siteStyles } from './shade.ts'

/**
 * The document of a page made in SHADE: the site's styles and theme in the head (the theme after the styles, so a
 * theme saved since the last publish wins). `nonce`: the preview's, from its Content-Security-Policy.
 */
export async function Document({ children, nonce }: { children: ReactNode, nonce?: string | undefined }) {
  const [data, styles] = await Promise.all([site().site(), siteStyles()])
  const theme = data.theme
  return (
    <html lang={data.locale} data-shade-mode={startingMode(theme)}>
      <head>
        {theme?.darkColors && <script nonce={nonce} dangerouslySetInnerHTML={{ __html: MODE_SCRIPT }} />}
        {/* Compiled and checked by SHADE: written as they are. */}
        {styles && <style nonce={nonce} data-shade-styles="" dangerouslySetInnerHTML={{ __html: styles }} />}
        {theme && <style nonce={nonce} dangerouslySetInnerHTML={{ __html: fontFacesCss(data.fontFaces ?? []) + themeToCss(theme) }} />}
      </head>
      <body>{children}</body>
    </html>
  )
}
