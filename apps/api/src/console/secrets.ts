/**
 * The secrets an environment holds, so a console command never prints one: the doctor's checks, `env --check`'s
 * problems and `queue`'s errors pass through `hideSecrets` before they are printed.
 */
import { ENV_NAMES, SECRET_ENV_NAME } from '../config.ts'
import { INSTANCE_SECRETS } from '../instance-secrets.ts'

/**
 * The password in a connection URL, as written, or null without one: what lies between the first `:` after `://` and
 * the last `@`, so a password with an unencoded `@`, `/` or `#` is still found whole.
 */
export function passwordOf(value: string): string | null {
  const start = value.indexOf('://')
  if (start < 0) return null
  const rest = value.slice(start + 3)
  const at = rest.lastIndexOf('@')
  if (at < 0) return null
  const userinfo = rest.slice(0, at)
  const colon = userinfo.indexOf(':')
  return colon < 0 ? null : userinfo.slice(colon + 1)
}

/** The connection URLs the API reads (`*_URL`) that hold a password, by name. */
export function urlsWithPasswords(env: NodeJS.ProcessEnv): [string, string][] {
  return ENV_NAMES.filter(name => name.endsWith('_URL')).flatMap((name) => {
    const password = passwordOf(env[name] ?? '')
    return password ? [[name, password] as [string, string]] : []
  })
}

/**
 * The values no message may show: every variable the API reads whose name says it is a secret, the instance's
 * generated secrets, and the passwords in the connection URLs, as written and decoded.
 */
export function secretsOf(env: NodeJS.ProcessEnv): string[] {
  const named = [...ENV_NAMES.filter(name => SECRET_ENV_NAME.test(name)), ...INSTANCE_SECRETS.map(secret => secret.name)]
    .flatMap(name => (env[name] ?? '').split(',').map(part => part.trim()))
  const passwords = urlsWithPasswords(env).flatMap(([, password]) => {
    try {
      return [password, decodeURIComponent(password)]
    } catch {
      return [password]
    }
  })
  // Longest first, so a secret that holds another is hidden whole; too short to mean anything, left alone.
  return [...new Set([...named, ...passwords])].filter(value => value.length >= 4).sort((a, b) => b.length - a.length)
}

/** `text` with every one of `secrets` replaced by `***`. */
export function hideSecrets(text: string, secrets: readonly string[]): string {
  return secrets.reduce((hidden, secret) => hidden.replaceAll(secret, '***'), text)
}
