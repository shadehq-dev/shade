import { createHash } from 'node:crypto'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { asModule } from '../../../../kernel/context.ts'
import { isInstalledModuleOn } from '../../../../kernel/modules/switch.ts'
import type { LinkView } from '../shared/codes.ts'

/*
 * SHADE's own page for a signed link (decision 0002 point 21.8): the default, when no frontend shows links on a page of
 * its own. It renders a `LinkView` (an owner gives words, never HTML): a title, paragraphs and, while the link works,
 * one form that POSTs back (a mail scanner that follows a link changes nothing), with the link in hidden fields and an
 * optional choice as radio buttons. No script; its one stylesheet is SHADE's few rules on the site's theme variables
 * (the module that gives a theme, `links.theme`), allowed by its hash in the page's Content-Security-Policy. Never
 * cached, indexed or sent on as a referrer.
 */

const themes = new Map<string, (ctx: ServiceContext) => Promise<string>>()

/** The theme of SHADE's link page, from a module's `links.theme`. */
export function registerLinkTheme(plugin: string, theme: (ctx: ServiceContext) => Promise<string>): void {
  themes.set(plugin, theme)
}
export function unregisterLinkThemes(): void {
  themes.clear()
}

/** The theme's CSS, from the first module that gives one and is on (by name); empty without. */
export async function linkTheme(ctx: ServiceContext): Promise<string> {
  const [name, theme] = [...themes].filter(([plugin]) => isInstalledModuleOn(plugin)).sort(([a], [b]) => a.localeCompare(b))[0] ?? []
  if (!name || !theme) return ''
  return theme(asModule(ctx, name))
}

/**
 * SHADE's rules, on the theme's variables with plain fallbacks, in SHADE's design language (shade-brand tokens version
 * 3): a pill button, the choice in a panel at the theme's radius, every control at least 44 px to touch, and a 2 px
 * focus ring in the ink, 3 px off, as on the site.
 */
const BASE_CSS = 'body{margin:0;background:var(--color-background,#fff);color:var(--color-text,#404040);font-family:var(--font-body,system-ui,sans-serif);line-height:1.5}'
  + 'main{max-width:36rem;margin:0 auto;padding:3rem 1rem}h1{font-family:var(--font-heading,inherit);font-size:1.75rem;line-height:1.2;letter-spacing:-0.035em;color:var(--color-primary,#171717)}'
  + 'fieldset{border:1px solid var(--color-border,#e5e5e5);border-radius:var(--radius,16px);padding:.5rem 1rem;margin:0 0 1rem}'
  + 'label{display:flex;align-items:center;gap:.5rem;min-height:44px}'
  + 'button{font:inherit;font-weight:500;cursor:pointer;min-height:44px;padding:.6rem 1.4rem;border:0;border-radius:9999px;background:var(--color-primary,#171717);color:var(--color-primary-contrast,#fff)}'
  + 'button:focus-visible,input:focus-visible{outline:2px solid var(--color-primary,#171717);outline-offset:3px}'

const escape = (text: string) => text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[char]!)

/** The form's own fields: where it posts and the link it carries. */
export interface LinkPageForm {
  action: string
  hidden: Record<string, string>
}

/** SHADE's page for what a link shows: 404 for a link that does not work. */
export function linkPage(view: LinkView, form: LinkPageForm, theme = ''): Response {
  const language = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(view.language) ? view.language : 'en'
  let body = view.text.map(paragraph => `<p>${escape(paragraph)}</p>`).join('')
  if (view.status === 'open' && view.action) {
    const hidden = Object.entries(form.hidden).map(([name, value]) => `<input type="hidden" name="${escape(name)}" value="${escape(value)}">`).join('')
    const choose = view.action.choose
      ? `<fieldset><legend>${escape(view.action.choose.legend)}</legend>${view.action.choose.options.map((option, index) =>
        `<p><label><input type="radio" name="choice" value="${escape(option.value)}"${index === 0 ? ' checked' : ''} required> ${escape(option.label)}</label></p>`).join('')}</fieldset>`
      : ''
    body += `<form method="post" action="${escape(form.action)}">${hidden}${choose}<button type="submit">${escape(view.action.button)}</button></form>`
  }
  // A theme is never the page's markup: nothing in it can close the style element.
  const css = theme.replace(/<\/?style/gi, '') + BASE_CSS
  const hash = createHash('sha256').update(css).digest('base64')
  const html = `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escape(view.title)}</title><style>${css}</style></head><body><main><h1>${escape(view.title)}</h1>${body}</main></body></html>`
  return new Response(html, {
    status: view.status === 'invalid' ? 404 : 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'content-security-policy': `default-src 'none'; style-src 'sha256-${hash}'; font-src https: 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`
    }
  })
}
