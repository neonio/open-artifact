/**
 * The address checks that guard the host's outbound requests (the client metadata fetcher and webhook delivery):
 * `isPrivateAddress` judges an IPv6 literal from its bytes in any spelling (IPv4-mapped, -translated, -compatible,
 * NAT64, 6to4, Teredo), and a URL's host is judged after the URL parser normalised it (decimal, hex and octal IPv4, a
 * trailing dot).
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ipv6Bytes, isLocalHostname, isPrivateAddress } from '../src/core/mcp/config.ts';
import { webhookUrlProblem } from '../src/core/mcp/webhooks.ts';

test('isPrivateAddress: IPv4 ranges, and IPv6 judged by its bytes whatever the spelling', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1']) assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ['93.184.216.34', '8.8.8.8', '172.32.0.1']) assert.equal(isPrivateAddress(ip), false, ip);
  const privateV6 = [
    '::',
    '::1',
    '0:0:0:0:0:0:0:1',
    '[::1]',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '[::ffff:7f00:1]',
    '0:0:0:0:0:ffff:7f00:0001',
    '::ffff:a9fe:a9fe',
    '::ffff:10.0.0.1',
    '::ffff:0:7f00:1',
    '::7f00:1',
    '::127.0.0.1',
    '::a00:1',
    '64:ff9b::7f00:1',
    '64:ff9b::10.0.0.1',
    '64:ff9b:1::1',
    '2002:7f00:1::',
    '2002:a9fe:a9fe::1',
    '2001:0:4136:e378:8000:63bf:3fff:fdd2',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'fe80::1%en0',
    'fec0::1',
    'ff02::1',
    '1:2:3', // not an address: refused
    '::ffff:999.0.0.1',
  ];
  for (const ip of privateV6) assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ['2606:4700::1111', '::ffff:5db8:d822', '::ffff:93.184.216.34', '64:ff9b::808:808', '2002:808:808::1', '2a00:1450:4001::1']) assert.equal(isPrivateAddress(ip), false, ip);
  assert.deepEqual([...ipv6Bytes('::ffff:127.0.0.1')!], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 127, 0, 0, 1]);
  assert.equal(ipv6Bytes('1::2::3'), null);
  assert.equal(ipv6Bytes('1:2:3:4:5:6:7:8:9'), null);
});

test('a URL host is judged after the parser normalised it: IPv6 literals, IPv4 in decimal, hex or octal, a trailing dot', () => {
  const refused = [
    'https://[::ffff:127.0.0.1]/in',
    'https://[::ffff:a9fe:a9fe]/in',
    'https://[::ffff:169.254.169.254]/in',
    'https://[64:ff9b::7f00:1]/in',
    'https://[2002:7f00:1::]/in',
    'https://[::127.0.0.1]/in',
    'https://2130706433/in',
    'https://0x7f.1/in',
    'https://0177.0.0.1/in',
    'https://127.0.0.1./in',
    'https://localhost./in',
    'https://app.localhost./in',
  ];
  for (const url of refused) {
    assert.equal(isLocalHostname(new URL(url).hostname), true, url);
    assert.equal(webhookUrlProblem(url, false), 'names a private or local address.', url);
  }
  assert.equal(webhookUrlProblem('https://hooks.example./in', false), null);
  assert.equal(webhookUrlProblem('https://[2606:4700::1111]/in', false), null);
});
