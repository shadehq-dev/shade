import { describe, expect, it } from 'vitest'
import { judgeSmtp, permanentRefusal } from '../../../../../features/email/server/drivers/smtp.ts'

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

describe('judgeSmtp (decision 0047)', () => {
  it('counts no connection, a time-out and a 421 as the server down, and any other answer as the server up', () => {
    expect(judgeSmtp({ error: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNECTION' }) })).toEqual({ kind: 'failure', note: 'connection' })
    expect(judgeSmtp({ error: Object.assign(new Error('Greeting never received'), { code: 'ETIMEDOUT' }) })).toEqual({ kind: 'failure', note: 'timeout' })
    expect(judgeSmtp({ error: Object.assign(new Error('Service not available'), { code: 'EENVELOPE', responseCode: 421 }) })).toEqual({ kind: 'failure', note: '421' })
    expect(judgeSmtp({ error: Object.assign(new Error('Mailbox unavailable'), { code: 'EENVELOPE', responseCode: 550 }) })).toEqual({ kind: 'answer' })
    expect(judgeSmtp({ error: Object.assign(new Error('Invalid login'), { code: 'EAUTH', responseCode: 535 }) })).toEqual({ kind: 'answer' })
    expect(judgeSmtp({ result: { messageId: '<a@b>' } })).toEqual({ kind: 'answer' })
  })
})
