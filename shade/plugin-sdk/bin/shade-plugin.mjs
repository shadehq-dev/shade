#!/usr/bin/env node
// The plugin SDK's command (tools/cli.ts). Plugins are TypeScript, so it runs through tsx.
import { register } from 'tsx/esm/api'

register()
const { run } = await import('../tools/cli.ts')
process.exitCode = await run(process.argv.slice(2))
