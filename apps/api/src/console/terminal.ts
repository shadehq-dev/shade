/**
 * What the console commands ask on a terminal or read from stdin: answers checked with the API's rules, a password
 * without echo, the first line of a pipe. Its own module, not a command: a command's module runs itself when it is the
 * bundle being run, so commands never import each other (test/console/commands.test.ts).
 */
import { createInterface } from 'node:readline'
import { createInterface as createPrompt } from 'node:readline/promises'
import type * as z from 'zod'
import { Password } from '@shadestack/core/schema'

/** Why an answer is refused (the first issue of the API's own rule), or null when it passes. */
export function problemWith(rule: z.ZodType, value: string): string | null {
  const result = rule.safeParse(value)
  return result.success ? null : (result.error.issues[0]?.message ?? 'Not valid')
}

/** Asks on the terminal (visible) until the answer passes the rule. */
export async function ask(question: string, rule: z.ZodType): Promise<string> {
  for (;;) {
    const prompt = createPrompt({ input: process.stdin, output: process.stderr })
    const cancelled = new Promise<never>((_, reject) => prompt.once('SIGINT', () => reject(new Error('Cancelled'))))
    try {
      const answer = (await Promise.race([prompt.question(question), cancelled])).trim()
      const problem = problemWith(rule, answer)
      if (!problem) return answer
      process.stderr.write(`  ${problem}\n`)
    } finally {
      prompt.close()
    }
  }
}

/** Reads the first line of a stream (the password piped in with --password-stdin). */
export async function readFirstLine(input: NodeJS.ReadableStream): Promise<string> {
  const lines = createInterface({ input, crlfDelay: Infinity })
  try {
    for await (const line of lines) return line
    return ''
  } finally {
    lines.close()
  }
}

/** Reads one line from the terminal without echoing it. */
export function readHidden(prompt: string): Promise<string> {
  const stdin = process.stdin
  process.stderr.write(prompt)
  stdin.setRawMode(true)
  stdin.setEncoding('utf8')
  stdin.resume()
  return new Promise((resolve, reject) => {
    let value = ''
    const finish = () => {
      stdin.off('data', onData)
      stdin.setRawMode(false)
      stdin.pause()
      process.stderr.write('\n')
    }
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n' || char === '\u0004') {
          finish()
          resolve(value)
          return
        }
        if (char === '\u0003') {
          finish()
          reject(new Error('Cancelled'))
          return
        }
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1)
        else value += char
      }
    }
    stdin.on('data', onData)
  })
}

/** Interactive password prompt (no echo): asked until it passes the API's rule and is typed the same twice. */
export async function promptPassword(): Promise<string> {
  if (!process.stdin.isTTY) throw new Error('stdin is not a terminal: pipe the password in with --password-stdin')
  for (;;) {
    const first = await readHidden('Password (at least 12 characters): ')
    const problem = problemWith(Password, first)
    if (problem) {
      process.stderr.write(`  ${problem}\n`)
      continue
    }
    if (await readHidden('Repeat password: ') === first) return first
    process.stderr.write('  The passwords differ; type it again.\n')
  }
}

/** The database as host, port and name, without the credentials: so it is clear where the admin goes. */
export function describeDatabase(url: string): string {
  try {
    const { hostname, port, pathname } = new URL(url)
    return `${hostname}${port ? `:${port}` : ''}${pathname}`
  } catch {
    return 'the database in DATABASE_URL'
  }
}
