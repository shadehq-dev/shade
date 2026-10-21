/*
 * The public keys the e2e fixtures are signed with: `greeter-signed.shade-plugin.json` (decision 0007) and the
 * `dev-probe-*.shade-plugin.json` packages (decisions 0007, 0011). Their private keys are not kept: to re-sign, make a
 * new pair (`shade-plugin keys`; for the packages, fixtures/make-packages.ts does it) and put its public key here.
 */
export const UPLOAD_TEST_KEY = 'shade-tests=ewK7EicMmCHhfa/PIZ80zEKB9/sxDEp3kjr7c3pgrbo='
export const PACKAGE_TEST_KEY = 'shade-tests-packages=ga87AXz+CXE1u5CZf2jKa+pKTmEh4mQt39ZD3u2eqlk='
/** The key of the packages of plugins that build on other plugins (decision 0009; fixtures/make-requires-packages.ts). */
export const REQUIRES_TEST_KEY = 'shade-tests-requires=PFNckELUMkMJjVNFxxyxOrYxc8YDhQ7twXitKS7FweA='
