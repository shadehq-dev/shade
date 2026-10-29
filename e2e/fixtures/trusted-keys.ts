/*
 * The public keys the e2e fixtures are signed with: `greeter-signed.shade-plugin.json` (decision 0007) and the
 * `dev-probe-*.shade-plugin.json` packages (decisions 0007, 0011; made again with a new key on 22 October 2026 for the team
 * and users rename, and again for the user API, approved by Dimitri). Their private keys are not kept: to re-sign, make a
 * new pair (`shade-plugin keys`; for the packages, fixtures/make-packages.ts does it) and put its public key here.
 */
export const UPLOAD_TEST_KEY = 'shade-tests=+xo4mV492sJS7w2CNstHbxWMWRwA6Swlpjypy7Yhwu4='
export const PACKAGE_TEST_KEY = 'shade-tests-packages=LEzk11vJLRHTtOqNo5jxYAV+R+3em5CtMCeKDP26Cmo='
/** The key of the packages of plugins that build on other plugins (decision 0009; fixtures/make-requires-packages.ts). */
export const REQUIRES_TEST_KEY = 'shade-tests-requires=PFNckELUMkMJjVNFxxyxOrYxc8YDhQ7twXitKS7FweA='
