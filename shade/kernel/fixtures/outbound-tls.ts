/*
 * A self-signed certificate for example.test, *.example.test and *.cdn.example.test (valid until 2126), with its key: only for the
 * outgoing-call tests' local https server (`outbound.test.ts`), which trust it alone. `.test` is reserved (RFC 2606),
 * so nothing real answers to these names; the key opens nothing. Allowed in .gitleaks.toml as a test fixture.
 */

export const TEST_TLS_KEY = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg+CR36hnBj8yCKpsP
Ng162NiczHobbFvKKlmQNJZ4Hr6hRANCAAThkZlAysQrfMf0LonDVK1wxpT+XrPi
pV5bEnikTNlZOL/VFlzZaph/u1OM2AfKDO3lwrEQbhpClOkUl1MNH80C
-----END PRIVATE KEY-----
`

export const TEST_TLS_CERT = `-----BEGIN CERTIFICATE-----
MIIBxDCCAWqgAwIBAgIUc88QiMzOoWH8Lo6ECjvwlBWf7H8wCgYIKoZIzj0EAwIw
FzEVMBMGA1UEAwwMZXhhbXBsZS50ZXN0MCAXDTI2MTAyMzE0NTYyNVoYDzIxMjYw
OTI5MTQ1NjI1WjAXMRUwEwYDVQQDDAxleGFtcGxlLnRlc3QwWTATBgcqhkjOPQIB
BggqhkjOPQMBBwNCAAThkZlAysQrfMf0LonDVK1wxpT+XrPipV5bEnikTNlZOL/V
FlzZaph/u1OM2AfKDO3lwrEQbhpClOkUl1MNH80Co4GRMIGOMB0GA1UdDgQWBBRc
Fndjh81/p6wKpCP2owYn65bRqjAfBgNVHSMEGDAWgBRcFndjh81/p6wKpCP2owYn
65bRqjAPBgNVHRMBAf8EBTADAQH/MDsGA1UdEQQ0MDKCDGV4YW1wbGUudGVzdIIO
Ki5leGFtcGxlLnRlc3SCEiouY2RuLmV4YW1wbGUudGVzdDAKBggqhkjOPQQDAgNI
ADBFAiB5KH1Qyimpc0uqtcuXvZkGZ6tYIZpuT0QWyBemDy9U7AIhAKDVaCOJMEbh
t/nO1wVKweSR0QUY60SJijIH6IoqVUT2
-----END CERTIFICATE-----
`
