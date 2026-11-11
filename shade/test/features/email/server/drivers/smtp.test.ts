import { describe, expect, it } from 'vitest'
import { permanentRefusal } from '../../../../../features/email/server/drivers/smtp.ts'

/* A mail server's answer while sending (decision 0043 point 1): only a 5xx to a recipient is a hard bounce. */
describe('permanentRefusal', () => {
  it('reads a 5xx envelope refusal as a hard bounce, with the refused addresses and the code', () => {
    expect(permanentRefusal({ code: 'EENVELOPE', responseCode: 550, rejected: ['Gone@Example.org'] })).toEqual({ addresses: ['gone@example.org'], code: '550' })
    expect(permanentRefusal({ code: 'EENVELOPE', responseCode: 553, recipient: 'x@example.org' })).toEqual({ addresses: ['x@example.org'], code: '553' })
  })

  it('leaves a 4xx, a time-out or a connection error to be tried again', () => {
    expect(permanentRefusal({ code: 'EENVELOPE', responseCode: 450, rejected: ['busy@example.org'] })).toBeNull()
    expect(permanentRefusal({ code: 'ETIMEDOUT' })).toBeNull()
    expect(permanentRefusal({ code: 'ECONNECTION', responseCode: 554 })).toBeNull()
    expect(permanentRefusal(new Error('socket hang up'))).toBeNull()
    expect(permanentRefusal(null)).toBeNull()
  })
})
