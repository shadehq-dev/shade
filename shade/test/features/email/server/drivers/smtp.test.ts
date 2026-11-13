import { describe, expect, it } from 'vitest'
import { judgeSmtp, permanentRefusal } from '../../../../../features/email/server/drivers/smtp.ts'

/* A mail server's answer while sending (decision 0010 point 29.1): only a 5xx to a recipient is a hard bounce. */
describe('permanentRefusal', () => {
  it('reads a 5xx envelope refusal as a hard bounce, with the refused addresses and the code', () => {
    expect(permanentRefusal({ code: 'EENVELOPE', responseCode: 550, command: 'RCPT TO', rejected: ['Gone@Example.org'] })).toEqual({ addresses: ['gone@example.org'], code: '550' })
    expect(permanentRefusal({ code: 'EENVELOPE', responseCode: 553, command: 'RCPT TO', recipient: 'x@example.org' })).toEqual({ addresses: ['x@example.org'], code: '553' })
  })

  it('never blames the recipients for a 5xx to the sender or the message (MAIL FROM, DATA)', () => {
    // A sender domain the relay refuses, a message over its size limit, a spam rejection: no address is at fault.
    expect(permanentRefusal({ code: 'EENVELOPE', responseCode: 550, command: 'MAIL FROM' })).toBeNull()
    expect(permanentRefusal({ code: 'EENVELOPE', responseCode: 552, command: 'DATA' })).toBeNull()
    expect(permanentRefusal({ code: 'EENVELOPE', responseCode: 554, command: 'DATA' })).toBeNull()
    // A refusal to recipients that names none blames nobody either.
    expect(permanentRefusal({ code: 'EENVELOPE', responseCode: 550, command: 'RCPT TO', rejected: [] })).toBeNull()
  })

  it('leaves a 4xx, a time-out or a connection error to be tried again', () => {
    expect(permanentRefusal({ code: 'EENVELOPE', responseCode: 450, rejected: ['busy@example.org'] })).toBeNull()
    expect(permanentRefusal({ code: 'ETIMEDOUT' })).toBeNull()
    expect(permanentRefusal({ code: 'ECONNECTION', responseCode: 554 })).toBeNull()
    expect(permanentRefusal(new Error('socket hang up'))).toBeNull()
    expect(permanentRefusal(null)).toBeNull()
  })
})

describe('judgeSmtp (decision 0019 point 13)', () => {
  it('counts no connection, a time-out and a 421 as the server down, and any other answer as the server up', () => {
    expect(judgeSmtp({ error: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNECTION' }) })).toEqual({ kind: 'failure', note: 'connection' })
    expect(judgeSmtp({ error: Object.assign(new Error('Greeting never received'), { code: 'ETIMEDOUT' }) })).toEqual({ kind: 'failure', note: 'timeout' })
    expect(judgeSmtp({ error: Object.assign(new Error('Service not available'), { code: 'EENVELOPE', responseCode: 421 }) })).toEqual({ kind: 'failure', note: '421' })
    expect(judgeSmtp({ error: Object.assign(new Error('Mailbox unavailable'), { code: 'EENVELOPE', responseCode: 550 }) })).toEqual({ kind: 'answer' })
    expect(judgeSmtp({ error: Object.assign(new Error('Invalid login'), { code: 'EAUTH', responseCode: 535 }) })).toEqual({ kind: 'answer' })
    expect(judgeSmtp({ result: { messageId: '<a@b>' } })).toEqual({ kind: 'answer' })
  })
})
