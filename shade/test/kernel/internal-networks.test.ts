import { describe, expect, it } from 'vitest'
import { INTERNAL_NETWORKS, isOwnNetwork } from '../../kernel/internal-networks.ts'

describe('isOwnNetwork', () => {
  it('holds every address of INTERNAL_NETWORKS and nothing else', () => {
    const inside = ['10.0.0.1', '10.255.255.255', '172.16.0.1', '172.31.255.255', '192.168.1.1', '127.0.0.1', '169.254.169.254', '::1', 'fd00::1', 'fc00::5', 'fe80::1', 'febf::1']
    for (const ip of inside) expect(isOwnNetwork(ip), ip).toBe(true)
    // Not our proxies, though no outgoing call may reach them either (isInternalAddress): "this network", carrier-grade
    // NAT, the unspecified address, multicast; and anything that is no address at all.
    const outside = ['172.15.255.255', '172.32.0.1', '192.169.0.1', '0.0.0.0', '100.64.0.1', '224.0.0.1', '203.0.113.7', '::', '2001:db8::1', 'fec0::1', 'not-an-ip', '']
    for (const ip of outside) expect(isOwnNetwork(ip), ip).toBe(false)
  })

  it('reads every network of the list it shares with Better Auth', () => {
    for (const network of INTERNAL_NETWORKS) expect(isOwnNetwork(network.split('/')[0]!), network).toBe(true)
  })
})
