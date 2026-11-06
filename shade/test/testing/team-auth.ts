import { createHmac } from 'node:crypto'

/** RFC 6238 code (SHA-1, 6 digits, 30 s) for the base32 secret of an `otpauth://` link, like an authenticator app. */
export function totp(uri: string, at = Date.now()): string {
  const secret = new URL(uri).searchParams.get('secret')!.replace(/=+$/, '').toUpperCase()
  let bits = ''
  for (const char of secret) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(char).toString(2).padStart(5, '0')
  const key = Buffer.from(bits.match(/.{8}/g)!.map(byte => Number.parseInt(byte, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)))
  const hmac = createHmac('sha1', key).update(counter).digest()
  const offset = hmac[hmac.length - 1]! & 0xf
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

/** Request headers carrying the cookies a response set, like a browser sending them back. */
export function cookiesOf(response: Headers): Headers {
  return new Headers({ cookie: response.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ') })
}
