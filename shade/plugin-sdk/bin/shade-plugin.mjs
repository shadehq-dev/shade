#!/usr/bin/env node
// The plugin SDK's command (tools/cli.ts). Plugins are TypeScript; Node strips the types itself.
const { run } = await import('../tools/cli.ts')
process.exitCode = await run(process.argv.slice(2))
