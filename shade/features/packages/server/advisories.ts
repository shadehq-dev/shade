import type { AdvisoryList } from '../shared/trust.ts'

/*
 * The advisory list shipped with this SHADE release (decisions 0011 point 6, 0018): known vulnerabilities in npm
 * packages a module may bundle, which the approval flow compares with a server package's `bundled` list. It ships in
 * the release, so approving makes no outside call; the screen says "as of" its date. Brought up to date before each
 * release: a package, the versions it affects as an npm range (several ranges joined with `||`), the advisory's GHSA id
 * and its summary. Each entry is checked against the GitHub advisory database (its affected ranges and summary) when
 * the list is updated.
 */
export const SHIPPED_ADVISORIES: AdvisoryList = {
  asOf: '2026-11-26',
  advisories: [
    { package: 'lodash', versions: '<4.17.21', id: 'GHSA-35jh-r3h4-6jhm', summary: 'Command injection in lodash' },
    { package: 'lodash', versions: '>=4.0.0 <=4.17.23', id: 'GHSA-r5fr-rjxr-66jc', summary: 'lodash vulnerable to Code Injection via `_.template` imports key names' },
    { package: 'minimist', versions: '>=1.0.0 <1.2.6 || <0.2.4', id: 'GHSA-xvch-5gv4-984h', summary: 'Prototype pollution in minimist' },
    { package: 'node-fetch', versions: '<2.6.7 || >=3.0.0 <3.1.1', id: 'GHSA-r683-j2x4-v87g', summary: 'node-fetch forwards secure headers to untrusted sites' }
  ]
}
