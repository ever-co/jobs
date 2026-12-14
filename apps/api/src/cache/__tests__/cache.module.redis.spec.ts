import 'reflect-metadata';

import { createHash } from 'crypto';
import * as net from 'net';

import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import type { Cache } from 'cache-manager';

import { MetricsModule } from '../../metrics/metrics.module';
import { AppCacheModule } from '../cache.module';
import { CacheService } from '../cache.service';

/**
 * What a running install keeps in Redis has to survive a package update: keyv 6
 * changes the key layout, and its `clear()` empties a Redis that other
 * applications share. cache-manager 7 reads the raw entries of keyv 5 only.
 */
interface StoredEntry {
  value: string;
  ttlMs?: number;
}

const NIL = '$-1\r\n';

function bulkString(text: string | undefined): string {
  if (text === undefined) return NIL;
  return `$${Buffer.byteLength(text)}\r\n${text}\r\n`;
}

/** Splits the RESP arrays in `buffer` into commands and returns what is left over. */
function readCommands(buffer: string): { commands: string[][]; rest: string } {
  const commands: string[][] = [];
  let rest = buffer;
  for (;;) {
    const header = /^\*(\d+)\r\n/.exec(rest);
    if (!header) return { commands, rest };
    let position = header[0].length;
    const command: string[] = [];
    for (let index = 0; index < Number(header[1]); index++) {
      const size = /^\$(\d+)\r\n/.exec(rest.slice(position));
      if (!size) return { commands, rest };
      const start = position + size[0].length;
      const end = start + Number(size[1]);
      if (rest.length < end + 2) return { commands, rest };
      command.push(rest.slice(start, end));
      position = end + 2;
    }
    commands.push(command);
    rest = rest.slice(position);
  }
}

/** The few Redis commands the cache sends, answered from a Map. */
class FakeRedis {
  readonly entries = new Map<string, StoredEntry>();
  private readonly sockets = new Set<net.Socket>();
  private readonly server = net.createServer((socket) => this.serve(socket));

  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    const { port } = this.server.address() as net.AddressInfo;
    return `redis://127.0.0.1:${port}`;
  }

  async stop(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise((resolve) => this.server.close(resolve));
  }

  private serve(socket: net.Socket): void {
    let pending = '';
    this.sockets.add(socket);
    socket.on('error', () => undefined);
    socket.on('close', () => this.sockets.delete(socket));
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      const { commands, rest } = readCommands(pending + chunk);
      pending = rest;
      for (const command of commands) socket.write(this.answer(command));
    });
  }

  private answer([name, ...args]: string[]): string {
    switch (name.toUpperCase()) {
      case 'GET':
        return bulkString(this.entries.get(args[0])?.value);
      case 'SET': {
        const ttlAt = args.indexOf('PX');
        const ttlMs = ttlAt === -1 ? undefined : Number(args[ttlAt + 1]);
        this.entries.set(args[0], { value: args[1], ttlMs });
        return '+OK\r\n';
      }
      case 'SCAN': {
        const prefix = args[args.indexOf('MATCH') + 1].replace(/\*$/, '');
        const keys = [...this.entries.keys()].filter((key) => key.startsWith(prefix));
        return `*2\r\n${bulkString('0')}*${keys.length}\r\n${keys.map(bulkString).join('')}`;
      }
      case 'UNLINK': {
        const removed = args.filter((key) => this.entries.delete(key));
        return `:${removed.length}\r\n`;
      }
      case 'CLIENT':
        return '+OK\r\n';
      // Newer clients open with this; answering it lets them run into the assertions.
      case 'HELLO':
        return `%1\r\n${bulkString('proto')}:3\r\n`;
      default:
        return `-ERR unknown command '${name}'\r\n`;
    }
  }
}

const SEARCH = { searchTerm: 'welder', location: 'Lisbon' };
const SEARCH_HASH = createHash('md5')
  .update(JSON.stringify({ location: 'Lisbon', searchTerm: 'welder' }))
  .digest('hex');
const SEARCH_KEY = `keyv::keyv:everjobs:${SEARCH_HASH}`;

describe('AppCacheModule with REDIS_URL', () => {
  const redis = new FakeRedis();
  let app: TestingModule;
  let cache: CacheService;

  beforeAll(async () => {
    const redisUrl = await redis.start();
    const settings = { cache: { enabled: true, redisUrl, expirySec: 60, maxItems: 500 } };
    app = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => settings] }),
        MetricsModule,
        AppCacheModule,
      ],
    }).compile();
    cache = app.get(CacheService);
  });

  beforeEach(() => redis.entries.clear());

  afterAll(async () => {
    await app.close();
    await redis.stop();
  });

  it('stores a search under the key that installs already use, for CACHE_EXPIRY', async () => {
    await cache.set(SEARCH, { jobs: ['a'] });

    expect([...redis.entries.keys()]).toEqual([SEARCH_KEY]);
    const entry = redis.entries.get(SEARCH_KEY);
    expect(entry?.ttlMs).toBe(60_000);
    expect(JSON.parse(String(entry?.value))).toEqual({
      value: { jobs: ['a'] },
      expires: expect.any(Number),
    });
  });

  it('reads an entry that was there before the process started', async () => {
    const stored = { value: { jobs: ['b'] }, expires: Date.now() + 60_000 };
    redis.entries.set(SEARCH_KEY, { value: JSON.stringify(stored) });

    await expect(cache.get(SEARCH)).resolves.toEqual({ jobs: ['b'] });
  });

  it('clears its own entries and leaves those of other applications', async () => {
    redis.entries.set('another-app:session', { value: 'x' });
    await cache.set(SEARCH, { jobs: ['a'] });

    await cache.clear();

    expect([...redis.entries.keys()]).toEqual(['another-app:session']);
  });

  it('keeps wrap() working for a module that injects the cache manager', async () => {
    const manager = app.get<Cache>(CACHE_MANAGER);
    const load = jest.fn().mockResolvedValue('loaded');

    await manager.wrap('a-key', load, 60_000);
    await expect(manager.wrap('a-key', load, 60_000)).resolves.toBe('loaded');

    expect(load).toHaveBeenCalledTimes(1);
  });
});
