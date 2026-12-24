import ipaddr from "ipaddr.js";

/**
 * SSRF policy: Recall only fetches public unicast addresses.
 *
 * Everything ipaddr.js classifies as anything other than "unicast" is refused: loopback,
 * private (RFC 1918), carrier-grade NAT, link-local (including cloud metadata at
 * 169.254.169.254), unique-local IPv6 (including fd00:ec2::254), multicast, broadcast,
 * reserved and documentation ranges, and IPv6 transition ranges (6to4, Teredo, NAT64) that
 * can embed a private IPv4 address. IPv4-mapped IPv6 (::ffff:10.0.0.1) is unwrapped and
 * judged as IPv4.
 */
export function isPublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  let parsed = ipaddr.parse(address);
  if (parsed.kind() === "ipv6") {
    const v6 = parsed as ipaddr.IPv6;
    if (v6.isIPv4MappedAddress()) parsed = v6.toIPv4Address();
  }
  return parsed.range() === "unicast";
}

/** URL.hostname wraps IPv6 literals in brackets; net and ipaddr want them bare. */
export function bareHostname(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
}
