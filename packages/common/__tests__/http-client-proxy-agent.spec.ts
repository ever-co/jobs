import 'reflect-metadata';

import * as http from 'http';
import * as net from 'net';
import type { AddressInfo, LookupFunction } from 'net';

import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';

import { HttpClient } from '../src/http/http-client';

/**
 * `HttpClient` hands its proxy agents the egress guard's DNS `lookup`, so a proxy
 * name that resolves to a private address is refused. Both agent packages keep
 * that option out of their types, so a new version could stop honouring it
 * without a type error. These tests send real requests through local proxies.
 */
type ProxyAgent = HttpsProxyAgent<string> | SocksProxyAgent;

const PROXY_NAME = 'proxy.test';
const ANSWER = 'through the proxy';

const servers: net.Server[] = [];
const sockets = new Set<net.Socket>();

function listen(server: net.Server): Promise<number> {
  servers.push(server);
  server.on('connection', (socket: net.Socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.on('close', () => sockets.delete(socket));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
  });
}

function pipeTo(target: { host: string; port: number }, client: net.Socket, greeting: Buffer): void {
  const upstream = net.connect(target.port, target.host, () => {
    client.write(greeting);
    upstream.pipe(client);
    client.pipe(upstream);
  });
  upstream.on('error', () => client.destroy());
  client.on('close', () => upstream.destroy());
}

function startTarget(): Promise<number> {
  return listen(http.createServer((_req, res) => res.end(ANSWER)));
}

/** A forward proxy that answers `CONNECT host:port`. */
function startHttpProxy(requests: string[]): Promise<number> {
  const server = http.createServer();
  server.on('connect', (req: http.IncomingMessage, client: net.Socket) => {
    requests.push(String(req.url));
    const [host, port] = String(req.url).split(':');
    pipeTo({ host, port: Number(port) }, client, Buffer.from('HTTP/1.1 200 Connection established\r\n\r\n'));
  });
  return listen(server);
}

/** A SOCKS5 proxy without authentication; it reads IPv4 targets and names. */
function startSocksProxy(requests: string[]): Promise<number> {
  const server = net.createServer((client) => {
    client.once('data', () => {
      client.write(Buffer.from([5, 0]));
      client.once('data', (request: Buffer) => {
        const isIpv4 = request[3] === 1;
        const hostEnd = isIpv4 ? 8 : 5 + request[4];
        const host = isIpv4 ? request.subarray(4, 8).join('.') : request.subarray(5, hostEnd).toString();
        const port = request.readUInt16BE(hostEnd);
        requests.push(`${host}:${port}`);
        pipeTo({ host, port }, client, Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
      });
    });
  });
  return listen(server);
}

function createAgent(proxy: string, lookup?: LookupFunction): ProxyAgent {
  const client = new HttpClient() as unknown as {
    createAgent(proxy: string, lookup?: LookupFunction): ProxyAgent;
  };
  return client.createAgent(proxy, lookup);
}

function request(port: number, agent: ProxyAgent): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/', agent }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (body += chunk));
      res.on('end', () => resolve(body));
    });
    req.on('error', reject);
  });
}

/** Resolves every name to loopback, the way a hosts file would. */
function loopbackLookup(): jest.Mock {
  return jest.fn((_host: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) => {
    if (options.all) {
      callback(null, [{ address: '127.0.0.1', family: 4 }]);
      return;
    }
    callback(null, '127.0.0.1', 4);
  });
}

function refusingLookup(): jest.Mock {
  return jest.fn((_host: string, _options: unknown, callback: (error: Error) => void) => {
    callback(new Error('refused by the egress guard'));
  });
}

afterEach(async () => {
  for (const socket of sockets) socket.destroy();
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

describe.each([
  { kind: 'HTTP', scheme: '', start: startHttpProxy, agentClass: HttpsProxyAgent },
  { kind: 'SOCKS5', scheme: 'socks5://', start: startSocksProxy, agentClass: SocksProxyAgent },
])('HttpClient through an $kind proxy', ({ scheme, start, agentClass }) => {
  it('reaches the target, and finds the proxy through the lookup it was given', async () => {
    const requests: string[] = [];
    const target = await startTarget();
    const proxyPort = await start(requests);
    const lookup = loopbackLookup();
    const agent = createAgent(`${scheme}${PROXY_NAME}:${proxyPort}`, lookup as unknown as LookupFunction);

    expect(agent).toBeInstanceOf(agentClass);
    await expect(request(target, agent)).resolves.toBe(ANSWER);
    expect(requests).toEqual([`127.0.0.1:${target}`]);
    expect(lookup.mock.calls.map(([host]) => host)).toEqual([PROXY_NAME]);
  });

  it('does not connect when the lookup refuses the proxy', async () => {
    const requests: string[] = [];
    const target = await startTarget();
    const proxyPort = await start(requests);
    const lookup = refusingLookup();
    const agent = createAgent(`${scheme}${PROXY_NAME}:${proxyPort}`, lookup as unknown as LookupFunction);

    await expect(request(target, agent)).rejects.toThrow('refused by the egress guard');
    expect(requests).toEqual([]);
  });

  it('uses an operator proxy by address without a lookup', async () => {
    const requests: string[] = [];
    const target = await startTarget();
    const proxyPort = await start(requests);
    const agent = createAgent(`${scheme}127.0.0.1:${proxyPort}`);

    await expect(request(target, agent)).resolves.toBe(ANSWER);
    expect(requests).toEqual([`127.0.0.1:${target}`]);
  });
});
