// The word check (AC1b, decision 0003 point 18): the two sides of the wall keep their own words.
//
//   - the team's side never says "user" (a team member is a team member, an account is an account);
//   - the accounts' side never says "group" (groups are the team's: sets of team members; accounts have organisations);
//   - "member" is never bare in the texts people read (admin texts, English): say "team member" or "organisation member".
//
// Run by `pnpm lint` (`pnpm words`). Code identifiers made of several words (`teamMember`, `memberId`) are not words
// of their own and are never flagged. Better Auth's own `user` (its model, its answers) is the one named exception,
// and a line may carry `words-ok: <reason>` when a word means something else there (a user agent, an icon's name).
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Where the team's side lives: its part (a module's folder since RS9a), the kernel's identity, the admin app and every part's admin screens. */
export const TEAM_SIDE = [
  /^shade\/modules\/team\/team\//, /^shade\/kernel\/identity\//, /^apps\/admin\/app\//, /^apps\/admin\/test\//,
  /^shade\/features\/[a-z-]+\/admin\//, /^shade\/modules\/[a-z-]+\/[a-z-]+\/admin\//, /^shade\/business\/[a-z-]+\/admin\//, /^shade\/test\/modules\/team\/team\//,
  /^apps\/api\/src\/http\/controllers\/(auth|team|tokens)\.ts$/
]
/** Where the accounts' side lives. */
export const ACCOUNT_SIDE = [/^shade\/features\/accounts\//, /^shade\/test\/features\/accounts\//]
/** The admin texts people read, in English. */
export const ENGLISH_TEXTS = [/\/locales\/en\.json$/, /^apps\/admin\/i18n\/locales\/en\.json$/]

/** What may keep the word on the team's side: Better Auth's own `user`, a user agent, an icon, the README of the team. */
const USER_OK = [
  /user[-_ ]?agent/i, /userAgent/, /lucide-(circle-)?users?\b/, /list-user-passkeys/, /\buser-select\b/,
  /\.users?\b/, /\buser\??:/, /\{ user\b/, /\buser\b\)/, /\.user\./, /\buser: \{/
]
/** Files where Better Auth's `user` model is the topic: only these may use the `USER_OK` shapes above. */
const BETTER_AUTH_FILES = [/^shade\/modules\/team\/team\/server\/auth(-store)?\.ts$/, /^shade\/test\/modules\/team\/team\/server\/auth\.test\.ts$/, /^shade\/modules\/team\/team\/README\.md$/]

// The places in an organisation (decision 0009) are owner, manager and member: the place's own name ("member": "Member",
// a "membership" value) and the three named together are no bare "member".
const PLACES = /^\s*"(member|membership)":\s*"(Member|member)"|\bowner, manager (and|or) member\b/gi
/** A JSON line's text without its key (keys are names, not words people read), the places and {placeholders}. */
const strip = line => line.replace(PLACES, '').replace(/^\s*"[^"]*":/, '').replace(/\{[^}]*\}/g, '')

/** One file's findings: `path:line: word`, from its lines. */
export function wordsIn(path, text) {
  const found = []
  const team = TEAM_SIDE.some(re => re.test(path))
  const account = ACCOUNT_SIDE.some(re => re.test(path))
  const english = ENGLISH_TEXTS.some(re => re.test(path))
  const betterAuth = BETTER_AUTH_FILES.some(re => re.test(path))
  text.split('\n').forEach((line, i) => {
    if (line.includes('words-ok:')) return
    const at = (word, why) => found.push(`${path}:${i + 1}: "${word}" ${why}`)
    if (team && /\busers?\b/i.test(line) && !(betterAuth && USER_OK.some(re => re.test(line))) && !USER_OK.slice(0, 5).some(re => re.test(line))) {
      at('user', 'on the team\'s side: say team member (or account, for the other side)')
    }
    if (account && /\bgroups?\b/i.test(line) && !/\bgroup:\s*'/.test(line) && !/\b(route|settings|menu) groups?\b/i.test(line)) at('group', 'on the accounts\' side: groups are the team\'s; accounts have organisations')
    if (english && /\bmembers?\b/i.test(strip(line).replace(/\b(team|organisation|group|Team|Organisation|Group) members?\b/g, ''))) {
      at('member', 'is never bare: say team member, or organisation member')
    }
  })
  return found
}

export function checkWords(root = ROOT) {
  const files = execFileSync('git', ['ls-files'], { cwd: root, maxBuffer: 1 << 28 }).toString().split('\n').filter(Boolean)
  const found = []
  for (const path of files) {
    if (!/\.(ts|vue|mjs|json|md)$/.test(path) || /\/migrations\/|^docs\/decisions\//.test(path)) continue
    if (!TEAM_SIDE.some(re => re.test(path)) && !ACCOUNT_SIDE.some(re => re.test(path)) && !ENGLISH_TEXTS.some(re => re.test(path))) continue
    found.push(...wordsIn(path, readFileSync(join(root, path), 'utf8')))
  }
  return found
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const found = checkWords()
  if (found.length) {
    console.error(`${found.length} word(s) on the wrong side of the wall (scripts/words.mjs):\n${found.join('\n')}`)
    process.exit(1)
  }
  console.log('Every side keeps its own words.')
}
