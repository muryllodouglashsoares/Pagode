import { BlockList, isIPv6 } from 'node:net';

const internal = new BlockList();
internal.addSubnet('127.0.0.0', 8);
internal.addSubnet('10.0.0.0', 8);
internal.addSubnet('172.16.0.0', 12);
internal.addSubnet('192.168.0.0', 16);
internal.addAddress('::1', 'ipv6');
internal.addSubnet('fc00::', 7, 'ipv6');

/**
 * Confia em `hops` proxies, e só quando a conexão imediata vem da rede interna. O Fastify
 * ignora um número puro em `trustProxy`, porque um cliente direto poderia forjar o IP.
 */
export function trustHops(hops: number): (address: string, hop: number) => boolean {
  return (address, hop) =>
    hop < hops && (hop > 0 || internal.check(address, isIPv6(address) ? 'ipv6' : 'ipv4'));
}
