/** Permissions of the commerce module. Product/category permissions come from their collections. */
export const COMMERCE_ACTIONS = [
  'commerce.orders.read',
  'commerce.orders.manage',
  'commerce.stock.manage'
] as const

declare module '@shadecms/shade/schema' {
  interface ActionRegistry {
    'commerce.orders.read': true
    'commerce.orders.manage': true
    'commerce.stock.manage': true
  }
}
