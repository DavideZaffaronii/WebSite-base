import { describe, expect, it } from 'vitest'
import { clientIpKey, toIpKey } from '../../../server/utils/abuse/client-ip.ts'

describe('chiave dell’IP', () => {
  it.each([
    ['203.0.113.7', '203.0.113.7'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    ['2001:0DB8:0001:0002::1', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
    // La forma IPv6 di un IPv4 non deve dare una seconda quota
    ['::ffff:203.0.113.7', '203.0.113.7'],
    ['::ffff:cb00:7107', '203.0.113.7'],
  ])('%s → %s', (address, key) => {
    expect(toIpKey(address)).toBe(key)
  })

  it('gli indirizzi dello stesso /64 condividono la chiave, gli altri no', () => {
    expect(toIpKey('2001:db8:1:2:aaaa::1')).toBe(toIpKey('2001:db8:1:2:bbbb::2'))
    expect(toIpKey('2001:db8:1:2::1')).not.toBe(toIpKey('2001:db8:1:3::1'))
  })

  it.each([
    '',
    'x',
    '256.1.1.1',
    '1.2.3',
    '1.2.3.4.',
    '1.2.3.04',
    '1.2.3.4, 5.6.7.8',
    '1::2::3',
    // Due `::` anche quando i gruppi scritti sono già otto
    '1:2:3:4::5:6:7:8::9',
    '1:2:3',
    ':::',
    'g::1',
  ])('rifiuta "%s"', (address) => {
    expect(toIpKey(address)).toBeNull()
  })

  it('usa solo CF-Connecting-IP', () => {
    const forged = {
      'X-Forwarded-For': '198.51.100.1',
      'X-Real-IP': '198.51.100.2',
      Forwarded: 'for=198.51.100.3',
    }
    expect(clientIpKey(new Headers({ ...forged, 'CF-Connecting-IP': '203.0.113.7' }))).toBe(
      '203.0.113.7',
    )
    expect(clientIpKey(new Headers(forged))).toBeNull()
  })
})
