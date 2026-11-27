/**
 * A fixture of core's tests (decision 0002 point 2, decision 0011): admin pages as an untrusted plugin has them, a
 * sandbox package (format 1) since only untrusted plugins describe pages with fields. A notice-banner plugin: an editor
 * sets the banner's text and colour on its page, saved into the plugin's kv, and its public route reads it from there
 * for the site. No instance ever has it.
 */
export const pagesProbe = {
  format: 1,
  formatVersion: 2,
  name: 'pages-probe',
  version: '0.1.0',
  description: 'Test only: an untrusted plugin with an admin page.',
  capabilities: { http: {}, kv: { data: { personal: 'none', purpose: 'The banner an editor set' } }, adminPages: {} },
  adminPages: [{
    slug: 'banner',
    title: { en: 'Notice banner', nl: 'Mededelingsbalk' },
    icon: 'i-lucide-megaphone',
    fields: [
      { kind: 'text', name: 'text', label: 'Text', required: true },
      { kind: 'text', name: 'colour', label: 'Colour' }
    ]
  }],
  routes: [{ method: 'GET', path: '/banner', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000 } }],
  code: 'import { kv } from "shade"\nexport default { async fetch() { return Response.json(await kv.get("admin:banner")) } }'
}
