import { isPreviewPath } from '@shadestack/client/preview'
import { previewPageHeaders } from '../../preview-policy.ts'
import { getRequestURL, setResponseHeader } from 'h3'
import { defineNitroPlugin, useRuntimeConfig } from 'nitropack/runtime'

/*
 * The server plugin the module adds (decision 0017): the preview page (`/preview`, under `app.baseURL`) gets its
 * headers and Content-Security-Policy once Nuxt has rendered it (`render:html`), from the parts of the page Nuxt
 * wrote itself (`previewPageHeaders`); no policy in development (Nitro's `import.meta.dev`). The environment is read
 * on each request: `SHADE_API_URL`, `SHADE_ACCOUNT_URL`, `SHADE_MEDIA_BASE_URL`.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('render:html', (html, { event, streaming }) => {
    const path = getRequestURL(event).pathname
    // Nitro may hand the path under the base path or without it; outside the base path Nuxt renders no page.
    if (!isPreviewPath(path, useRuntimeConfig().app.baseURL) && !isPreviewPath(path)) return
    if (streaming) throw new Error('The preview is rendered as one answer: switch off `streaming` for /preview in routeRules')
    for (const [name, value] of Object.entries(previewPageHeaders(html, process.env, import.meta.dev === true))) setResponseHeader(event, name, value)
  })
})
