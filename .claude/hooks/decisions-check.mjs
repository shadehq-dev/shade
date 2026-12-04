// Claude Code hook (PostToolUse on Edit|Write): after a decision record changes, run the decisions check
// (scripts/decisions.mjs) and hand its failures back, so a broken link or a missing index row is fixed at once.
// Reads the hook's JSON on stdin; prints nothing when the file is no record or the check passes.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const input = JSON.parse(readFileSync(0, 'utf8') || '{}')
const file = String(input.tool_input?.file_path ?? input.tool_response?.filePath ?? '').replaceAll('\\', '/')
if (!/\/docs\/decisions\/[^/]+\.md$/.test(file)) process.exit(0)

// <root>/docs/decisions/<record>.md → <root>, the checkout holding scripts/decisions.mjs.
const root = dirname(dirname(dirname(file)))
if (!existsSync(join(root, 'scripts/decisions.mjs'))) process.exit(0)
// Inside the workspace (shade/ beside .gitmodules) the workspace's check also reads the docs, site and modules.
const workspace = dirname(root)
const args = existsSync(join(workspace, '.gitmodules'))
  ? { cwd: workspace, argv: ['shade/scripts/decisions.mjs', '--submodules', '.'] }
  : { cwd: root, argv: ['scripts/decisions.mjs'] }

const run = spawnSync(process.execPath, args.argv, { cwd: args.cwd, encoding: 'utf8' })
if (run.status === 0) process.exit(0)
const output = `${run.stdout}${run.stderr}`.trim().slice(-4000)
console.log(JSON.stringify({
  decision: 'block',
  reason: `The decisions check (node ${args.argv.join(' ')}) fails after this edit:\n${output}`,
  systemMessage: 'Decisions check failed after editing a record.'
}))
