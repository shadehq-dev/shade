/*
 * The public keys the e2e fixtures are signed with: `greeter-signed.shade-plugin.json` (decision 0040) and the
 * `dev-probe-*.shade-plugin.json` packages (decisions 0044, 0053). Their private keys are not kept: to re-sign, make a
 * new pair (`shade-plugin keys`; for the packages, fixtures/make-packages.ts does it) and put its public key here.
 */
export const UPLOAD_TEST_KEY = 'shade-tests=ewK7EicMmCHhfa/PIZ80zEKB9/sxDEp3kjr7c3pgrbo='
export const PACKAGE_TEST_KEY = 'shade-tests-packages=p176kjmMq1xWTvrUIeRmyrxOnfU5vVAHQC2M6HSMVZI='
/** The key of the packages of plugins that build on other plugins (decision 0057; fixtures/make-requires-packages.ts). */
export const REQUIRES_TEST_KEY = 'shade-tests-requires=9hHTsb/HaI4t4gfY7jIYTkH+g/WsNZ8WZwIxIiGV47g='
