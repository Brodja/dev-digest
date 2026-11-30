import { BlockList, isIP } from 'node:net';

/**
 * Pure address classification for the SSRF guard. No I/O.
 * `isBlockedAddress` is true for anything that must not be fetched: private,
 * loopback, link-local, metadata, multicast, reserved, and anything that is
 * not an IP literal.
 */

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(net, prefix, 'ipv4');
}
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  blocked.addSubnet(net, prefix, 'ipv6');
}

export function stripBrackets(host: string): string {
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
}

/**
 * `::ffff:127.0.0.1` / `::ffff:7f00:1` -> `127.0.0.1`; anything else -> null.
 * The `::ffff:0:0/96` range is deliberately not in the BlockList: Node maps every
 * IPv4 address into it, so the rule would block all of IPv4.
 */
function unwrapMappedIpv4(ipv6: string): string | null {
  const m = ipv6.toLowerCase().match(/^(?:0{0,4}:){0,5}:?ffff:(.+)$/);
  if (!m?.[1]) return null;
  const tail = m[1];
  if (isIP(tail) === 4) return tail;
  const hex = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (!hex?.[1] || !hex[2]) return null;
  const hi = parseInt(hex[1], 16);
  const lo = parseInt(hex[2], 16);
  return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
}

export function isBlockedAddress(ip: string): boolean {
  const literal = stripBrackets(ip);
  const family = isIP(literal);
  if (family === 4) return blocked.check(literal, 'ipv4');
  if (family === 6) {
    const mapped = unwrapMappedIpv4(literal);
    return mapped ? blocked.check(mapped, 'ipv4') : blocked.check(literal, 'ipv6');
  }
  return true;
}
