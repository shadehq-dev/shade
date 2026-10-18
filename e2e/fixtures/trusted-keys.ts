/*
 * The public keys the e2e fixtures are signed with: `greeter-signed.shade-plugin.json` (decision 0040) and the
 * `dev-probe-*.shade-plugin.json` packages (decisions 0044, 0053). Their private keys are not kept: to re-sign, make a
 * new pair (`shade-plugin keys`; for the packages, fixtures/make-packages.ts does it) and put its public key here.
 */
export const UPLOAD_TEST_KEY = 'shade-tests=ewK7EicMmCHhfa/PIZ80zEKB9/sxDEp3kjr7c3pgrbo='
export const PACKAGE_TEST_KEY = 'shade-tests-packages=AKJ01w225CaIF6uCa7nbu9cwyyB+OpiJfVWtJ9Xr49Q='
