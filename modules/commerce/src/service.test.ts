import { describe, it } from 'vitest'

describe('checkout', () => {
  it.todo('takes prices from the published product versions, never from the request')
  it.todo('rejects unknown or unpublished SKUs with VALIDATION naming the line')
  it.todo('merges duplicate SKUs before checking stock')
  it.todo('reserves stock and creates a pending order with server-computed totals')
  it.todo('returns CONFLICT listing short lines and reserves nothing when any line is short')
  it.todo('two concurrent checkouts for the last unit: exactly one succeeds (row locks, sorted to avoid deadlocks)')
  it.todo('a retried checkout with the same Idempotency-Key returns the same order and payment, creating nothing')
  it.todo('marks the order failed and releases the reservation when the provider call fails')
})

describe('payment webhooks', () => {
  it.todo('ignores the webhook body and re-fetches the payment from the provider')
  it.todo('processes a duplicate delivery only once (webhook events table)')
  it.todo('marks the order paid and consumes the reservation (on_hand and reserved decrease)')
  it.todo('refuses to mark paid when the paid amount or currency differs from the order total')
  it.todo('releases the reservation on failed, canceled and expired payments')
  it.todo('a payment completing after the reservation expired is recorded as paid and flagged as oversold')
  it.todo('answers 400 without detail for an unparseable webhook')
})

describe('reservations', () => {
  it.todo('releases expired open reservations and marks their orders expired')
  it.todo('is idempotent and safe to run while webhooks are processed')
})

describe('admin', () => {
  it.todo('only allows the documented manual status transitions')
  it.todo('refunds at most the remaining amount and sets refunded when fully refunded')
  it.todo('refuses to set on-hand stock below the reserved units')
})
