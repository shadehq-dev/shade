import type { RenderResult } from '@shadestack/render'

/*
 * Which pages that are the visitor's own `shadeNoStore` kept out of shared caches, for `ShadeTree` to tell of one it
 * didn't. Types only from the rendering core: `ShadeTree` imports this in the browser too.
 */
const kept = new WeakSet<object>()
let told = false

/** Notes a result `shadeNoStore` sent with `Cache-Control: private, no-store`. */
export function keep(result: object): void {
  kept.add(result)
}

/** On the server, tells once that a page that is the visitor's own was rendered without `shadeNoStore`. */
export function tellUnkept(result: Partial<Pick<RenderResult, 'personal'>>): void {
  if (!result.personal || kept.has(result) || told || typeof window !== 'undefined') return
  told = true
  console.warn('[shade] A page rendered for a visitor (result.personal) without `shadeNoStore(result, setHeaders)` in its load function: a shared cache may keep it for others.')
}
