#!/usr/bin/env node
// The client's command (src/shade-types.ts): a frontend's collection types from an instance. Node strips the types itself.
const { run } = await import('../src/shade-types.ts')
process.exitCode = await run(process.argv.slice(2), process.env)
