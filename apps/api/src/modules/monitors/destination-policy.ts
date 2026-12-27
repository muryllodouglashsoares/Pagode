import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

/**
 * Política de destino (security.md §8). Só endereços unicast GLOBAIS são permitidos.
 *
 * No cadastro isto é apenas a primeira barreira: o DNS pode mudar depois (rebinding).
 * O worker da Fase 3 DEVE chamar `resolveDestination` a cada execução e a cada
 * redirecionamento, e conectar somente a um dos `addresses` retornados.
 */
export type HostResolver = (hostname: string) => Promise<string[]>;

export type Destination =
  { ok: true; addresses: string[] } | { ok: false; reason: 'PORT' | 'BLOCKED' | 'UNRESOLVED' };

const DNS_TIMEOUT_MS = 3000;

export const systemResolver: HostResolver = async (hostname) => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('DNS timeout')), DNS_TIMEOUT_MS);
  });
  try {
    const records = await Promise.race([lookup(hostname, { all: true, verbatim: true }), timeout]);
    return records.map((r) => r.address);
  } finally {
    clearTimeout(timer);
  }
};

const blocked4 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked4.addSubnet(network, prefix, 'ipv4');
}
// Endereço "público" que dá acesso à plataforma na Azure.
blocked4.addAddress('168.63.129.16', 'ipv4');

// IPv6: lista de permissão (2000::/3). Fora dela ficam ::1, ::ffff:0:0/96, 64:ff9b::/96,
// fc00::/7, fe80::/10 e multicast. Dentro dela, excluímos faixas especiais e túneis.
const global6 = new BlockList();
global6.addSubnet('2000::', 3, 'ipv6');
const blocked6 = new BlockList();
for (const [network, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const) {
  blocked6.addSubnet(network, prefix, 'ipv6');
}

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked4.check(address, 'ipv4');
  if (family === 6) return global6.check(address, 'ipv6') && !blocked6.check(address, 'ipv6');
  return false;
}

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa'];

/** Verificações que não dependem de rede. `raw` deve ser uma URL http(s) já validada. */
function inspectUrl(raw: string): { host: string } | { reason: 'PORT' | 'BLOCKED' } {
  const url = new URL(raw); // normaliza IPv4 decimal, hexadecimal e octal
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { reason: 'BLOCKED' };
  if (url.username || url.password) return { reason: 'BLOCKED' };
  if (!['', '80', '443'].includes(url.port)) return { reason: 'PORT' };

  const host = url.hostname
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '')
    .toLowerCase();
  if (isIP(host)) return isPublicAddress(host) ? { host } : { reason: 'BLOCKED' };
  // Nomes de um só rótulo (`intranet`, `localhost`) dependem da rede do servidor.
  if (!host.includes('.') || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) {
    return { reason: 'BLOCKED' };
  }
  return { host };
}

export async function resolveDestination(
  url: string,
  resolver: HostResolver = systemResolver,
): Promise<Destination> {
  const inspected = inspectUrl(url);
  if ('reason' in inspected) return { ok: false, reason: inspected.reason };
  const { host } = inspected;
  if (isIP(host)) return { ok: true, addresses: [host] };

  let addresses: string[];
  try {
    addresses = await resolver(host);
  } catch {
    return { ok: false, reason: 'UNRESOLVED' };
  }
  if (addresses.length === 0) return { ok: false, reason: 'UNRESOLVED' };
  // Um único endereço privado no conjunto reprova o nome inteiro (S-04).
  return addresses.every(isPublicAddress)
    ? { ok: true, addresses }
    : { ok: false, reason: 'BLOCKED' };
}
