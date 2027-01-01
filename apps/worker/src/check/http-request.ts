import { request as httpRequest } from 'node:http';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import type { LookupFunction } from 'node:net';
import { version } from '../../package.json';

export const MAX_HEADER_BYTES = 16 * 1024;
export const USER_AGENT = `Pagode-Monitor/${version}`;

/** Onde conectar um endereço JÁ validado. O padrão é o próprio endereço. */
export type Dial = (address: string, port: number) => { address: string; port: number };

export interface HeadRequest {
  url: URL;
  /** Endereços aprovados pela política para este salto. */
  addresses: string[];
  signal: AbortSignal;
  dial?: Dial;
  /** Autoridade certificadora adicional (só testes). */
  ca?: string;
  onConnect(address: string): void;
}

export interface HeadResponse {
  status: number;
  location: string | undefined;
}

/**
 * Um único GET, sem seguir redirecionamentos, que termina nos cabeçalhos: o corpo nunca é lido.
 * O DNS não é consultado de novo — o socket recebe somente os endereços já validados —, mas
 * `Host`, SNI e a verificação do certificado continuam usando o nome original.
 */
export function requestHead({
  url,
  addresses,
  signal,
  dial = (address, port) => ({ address, port }),
  ca,
  onConnect,
}: HeadRequest): Promise<HeadResponse> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const secure = url.protocol === 'https:';
  const port = url.port ? Number(url.port) : secure ? 443 : 80;
  const targets = addresses.map((address) => ({ ...dial(address, port), validated: address }));
  const primary = targets[0];
  if (!primary) return Promise.reject(new Error('nenhum endereço validado'));
  const isLiteral = isIP(host) !== 0;

  const lookup: LookupFunction = (_hostname, options, callback) => {
    const records = targets.map((t) => ({ address: t.address, family: isIP(t.address) }));
    if (options.all) callback(null, records);
    else callback(null, primary.address, isIP(primary.address));
  };

  return new Promise((resolve, reject) => {
    const options = {
      hostname: isLiteral ? primary.address : host,
      port: primary.port,
      path: `${url.pathname}${url.search}`,
      method: 'GET',
      headers: { host: url.host, 'user-agent': USER_AGENT, accept: '*/*', connection: 'close' },
      agent: false,
      lookup,
      autoSelectFamily: true,
      maxHeaderSize: MAX_HEADER_BYTES,
      signal,
    };
    const req: ClientRequest = secure
      ? httpsRequest({
          ...options,
          ...(isLiteral ? {} : { servername: host }),
          ...(ca ? { ca } : {}),
          rejectUnauthorized: true,
        })
      : httpRequest(options);

    const finish = (res: IncomingMessage) => {
      res.on('error', () => {});
      resolve({ status: res.statusCode ?? 0, location: res.headers.location });
      req.destroy();
    };
    req.on('socket', (socket) => {
      socket.once('connect', () => {
        const remote = socket.remoteAddress;
        if (remote) onConnect(targets.find((t) => t.address === remote)?.validated ?? remote);
      });
    });
    req.on('response', finish);
    req.on('upgrade', (res, socket) => {
      socket.destroy();
      finish(res);
    });
    // Permanece registrado depois de resolver: erros tardios do socket não derrubam o processo.
    req.on('error', reject);
    req.end();
  });
}
