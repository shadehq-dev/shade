import type { AdvisoryList } from '../shared/trust'

/*
 * The advisory list shipped with this SHADE release (decisions 0007 point 6, 0019): known vulnerabilities in npm
 * packages a plugin may bundle, which the approval flow compares with a server package's `bundled` list. It ships in
 * the release, so approving makes no outside call; the screen says "as of" its date. Brought up to date before each
 * release: a package and the versions it affects (an npm range), the advisory's GHSA id and one line on what it is.
 */
export const SHIPPED_ADVISORIES: AdvisoryList = {
  asOf: '2026-10-23',
  advisories: [
    { package: 'lodash', versions: '<4.17.21', id: 'GHSA-35jh-r3h4-6jhm', summary: 'Command injection through lodash.template' },
    { package: 'minimist', versions: '<1.2.6', id: 'GHSA-xvch-5gv4-984h', summary: 'Prototype pollution' },
    { package: 'node-fetch', versions: '<2.6.7', id: 'GHSA-r683-j2x4-v87g', summary: 'Forwards secure headers to other sites on a redirect' }
  ]
}
