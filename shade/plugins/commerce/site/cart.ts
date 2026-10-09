/**
 * Browser cart (no server state until checkout): lines in localStorage, prices shown from the static page
 * but always recomputed by the server at checkout. Used by AddToCart, CartDrawer and the checkout button.
 */
import type { CartLine, CheckoutInput, CheckoutResult } from '../shared/schema'

export const CART_STORAGE_KEY = 'shade-cart'
/** Fired on `window` after every change, so components on the page can re-render. */
export const CART_EVENT = 'shade:cart'

/** Current lines (empty on missing/corrupt storage). TODO(10-commerce): parse with CartLine, drop invalid lines. */
export function readCart(): CartLine[] {
  // TODO(10-commerce)
  throw new Error('Not implemented')
}

/** Adds quantity to a SKU (max 99 per line), saves, dispatches CART_EVENT. TODO(10-commerce) */
export function addToCart(_sku: string, _quantity = 1): void {
  // TODO(10-commerce)
  throw new Error('Not implemented')
}

/** Sets a line's quantity; 0 removes it. TODO(10-commerce) */
export function setQuantity(_sku: string, _quantity: number): void {
  // TODO(10-commerce)
  throw new Error('Not implemented')
}

export function clearCart(): void {
  // TODO(10-commerce): remove storage key, dispatch CART_EVENT.
  throw new Error('Not implemented')
}

/**
 * Starts checkout: POST `${apiUrl}/api/visitor/commerce/checkout` with an `Idempotency-Key` that stays the same
 * for retries of this attempt (store it in sessionStorage until the redirect), then `location.assign(checkoutUrl)`.
 * On 409 (stock) show which lines are short; on 429 ask to retry later. Clear the cart only on the confirmation page
 * once the order is paid.
 * TODO(10-commerce)
 */
export async function startCheckout(_apiUrl: string, _input: CheckoutInput): Promise<CheckoutResult> {
  // TODO(10-commerce)
  throw new Error('Not implemented')
}
