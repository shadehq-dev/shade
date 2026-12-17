import { createServer, type AddressInfo, type Server } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { useBreakers } from '../../../../../../kernel/breaker.ts'
import { OutboundRefusal } from '../../../../../../kernel/outbound.ts'
import { createSmtpDriver, judgeSmtp, permanentRefusal } from '../../../../../../modules/email/email/server/drivers/smtp.ts'

/* A mail server's answer while sending (decision 0013 point 22.1): only a 5xx to a recipient is a hard bounce. */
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

describe('judgeSmtp (decision 0018 point 13)', () => {
  it('counts no connection, a time-out and a 421 as the server down, and any other answer as the server up', () => {
    expect(judgeSmtp({ error: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNECTION' }) })).toEqual({ kind: 'failure', note: 'connection' })
    expect(judgeSmtp({ error: Object.assign(new Error('Greeting never received'), { code: 'ETIMEDOUT' }) })).toEqual({ kind: 'failure', note: 'timeout' })
    expect(judgeSmtp({ error: Object.assign(new Error('Service not available'), { code: 'EENVELOPE', responseCode: 421 }) })).toEqual({ kind: 'failure', note: '421' })
    expect(judgeSmtp({ error: Object.assign(new Error('Mailbox unavailable'), { code: 'EENVELOPE', responseCode: 550 }) })).toEqual({ kind: 'answer' })
    expect(judgeSmtp({ error: Object.assign(new Error('Invalid login'), { code: 'EAUTH', responseCode: 535 }) })).toEqual({ kind: 'answer' })
    expect(judgeSmtp({ result: { messageId: '<a@b>' } })).toEqual({ kind: 'answer' })
  })
})

/*
 * The SMTP host is checked as every call out is (kernel/outbound.ts, security review S7): resolved once, every address
 * public unless the operator allows an internal relay (`SHADE_SMTP_ALLOW_INTERNAL`), and the connection goes to the
 * address that was checked. A local TCP server stands in for the mail server; names resolve through a stub.
 */
describe('createSmtpDriver', () => {
  let server: Server
  let port = 0
  let connections = 0
  beforeAll(async () => {
    server = createServer((socket) => {
      connections++
      socket.end('554 no mail here\r\n')
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
  })
  afterAll(async () => {
    await new Promise(resolve => server.close(resolve))
  })
  beforeEach(() => {
    useBreakers(null)
    connections = 0
  })
  const message = { to: ['ann@example.org'], subject: 'Test', text: 'Test', from: { name: 'Voorbeeld', address: 'info@example.org' } }
  const driver = (internal: boolean, addresses: string[]) =>
    createSmtpDriver({ host: 'smtp.example.test', port, secure: false, username: '', password: null, internal }, { resolve: async () => addresses })

  it('refuses a host inside the server\'s own network before it connects', async () => {
    for (const inside of [['127.0.0.1'], ['10.0.0.5'], ['169.254.169.254'], ['::1'], ['8.8.8.8', '192.168.1.1']]) {
      await expect(driver(false, inside).send(message), inside.join()).rejects.toBeInstanceOf(OutboundRefusal)
    }
    await expect(createSmtpDriver({ host: '127.0.0.1', port, secure: false, username: '', password: null, internal: false }).send(message)).rejects.toBeInstanceOf(OutboundRefusal)
    expect(connections).toBe(0)
  })

  it('connects to the checked address of an internal host when the operator allows one', async () => {
    const sent = driver(true, ['127.0.0.1']).send(message)
    await expect(sent).rejects.not.toBeInstanceOf(OutboundRefusal)
    // The name resolves nowhere but through the stub: the connection went to the address that was checked.
    expect(connections).toBe(1)
  })

  it('never counts a refused host against the mail server\'s breaker', () => {
    expect(judgeSmtp({ error: new OutboundRefusal('internal', 'smtp://smtp.example.test') })).toEqual({ kind: 'neither' })
  })
})
