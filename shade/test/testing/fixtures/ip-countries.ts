// Country data for the tests: packIpCountries (modules/business/locations/server/ip-countries.ts) of these ranges, as `pnpm data:countries` would
// write them. 203.0.113.0/24 (the documentation range the tests send from) is NL.
//
// 1.0.0.0,1.0.0.255,AU
// 1.0.1.0,1.0.3.255,AU
// 1.0.4.0,1.0.7.255,CN
// 2.0.0.0,2.255.255.255,FR
// 203.0.113.0,203.0.113.255,NL
// 2001:200::,2001:200:ffff:ffff:ffff:ffff:ffff:ffff,JP
// 2a02:a400::,2a02:a4ff:ffff:ffff:ffff:ffff:ffff:ffff,NL
import type { IpCountryData } from '../../../modules/business/locations/server/ip-countries.ts'

export const CSV = '1.0.0.0,1.0.0.255,AU\n1.0.1.0,1.0.3.255,AU\n1.0.4.0,1.0.7.255,CN\n2.0.0.0,2.255.255.255,FR\n203.0.113.0,203.0.113.255,NL\n2001:200::,2001:200:ffff:ffff:ffff:ffff:ffff:ffff,JP\n2a02:a400::,2a02:a4ff:ffff:ffff:ffff:ffff:ffff:ffff,NL'

export const IP_COUNTRY_DATA: IpCountryData = { month: '2026-11', countries: 'AUCNFRJPNLZZ', v4: 'H4sIAAAAAAACCuNgaGho4ADDD//ZwexHjQd4GphYGRhZmVhZWAHcRSQ0IQAAAA==', v6: 'H4sIAAAAAAACCmNlaACBAwcaFEC0AIj4sP9FAxdYWIGVmZWFFQBJnUt7JAAAAA==' }
