import type { CommerceConfig } from './service'

/**
 * Plugin configuration is provided by the instance (apps/admin reads env and calls `configureCommerce` at startup)
 * so the plugin never reads env. Env names: `COMMERCE_MOLLIE_API_KEY`, `COMMERCE_SHIPPING_CENTS`,
 * `COMMERCE_RESERVATION_MINUTES`.
 */
let config: CommerceConfig | undefined

export function configureCommerce(value: CommerceConfig): void {
  config = value
}

/** The configuration, or an Error telling the operator what is missing. */
export function commerceConfig(): CommerceConfig {
  if (!config) throw new Error('Commerce is not configured: call configureCommerce() at startup (see docs/archive/todo/10-commerce.md)')
  return config
}
