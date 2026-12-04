#!/usr/bin/env node
// The module SDK's command (tools/cli.ts). Modules are TypeScript; Node strips the types itself.
const { run } = await import('../tools/cli.ts')
process.exitCode = await run(process.argv.slice(2))
