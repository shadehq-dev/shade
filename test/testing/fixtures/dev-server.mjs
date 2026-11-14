// A stand-in for `pnpm dev` in the dev:check test (test/scripts/dev-check.test.ts):
// `node dev-server.mjs <port> <status>` answers every request with that status; `node dev-server.mjs exit <code>`
// prints a line and exits with that code.
import { createServer } from 'node:http'

const [first, second] = process.argv.slice(2)
if (first === 'exit') {
  console.log('dev server failed to start')
  process.exit(Number(second))
}
createServer((_, response) => response.writeHead(Number(second)).end()).listen(Number(first), 'localhost', () => {
  console.log(`listening on ${first}`)
})
