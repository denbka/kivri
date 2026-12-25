import { INestApplication, InternalServerErrorException, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomBytes } from 'node:crypto';
import { Bucket } from '../src/infra/bucket';
import { MetricsModule } from '../src/infra/metrics.module';
import { StorageService } from '../src/packages/storage.service';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';

const original = process.env;
beforeEach(() => {
  process.env = {
    ...original,
    S3_BUCKET: 'releases',
    S3_ENDPOINT: 'https://storage.invalid',
    STORAGE_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  };
});
afterEach(() => {
  process.env = original;
  jest.restoreAllMocks();
});

describe('private object storage', () => {
  it('only indexes a bounded number of overlapping chunk reads', async () => {
    const store = new StorageService();
    const read = jest.spyOn(store, 'read').mockResolvedValue(Buffer.alloc(1));
    try {
      const first = Array.from({ length: 256 }, (_, i) => store.readChunk(String(i)));
      await Promise.all([
        ...first,
        store.readChunk('0'),
        store.readChunk('next'),
        store.readChunk('next'),
      ]);
      expect(read).toHaveBeenCalledTimes(258);
      expect(store.stats.sharedChunkReads).toBe(1);
      await Promise.all([store.readChunk('next'), store.readChunk('next')]);
      expect(read).toHaveBeenCalledTimes(259);
    } finally {
      store.onModuleDestroy();
    }
  });

  it('forgets failed reads and never merges different blobs or archive reads', async () => {
    const store = new StorageService();
    const bytes = randomBytes(32);
    const read = jest
      .spyOn(store, 'read')
      .mockResolvedValue(bytes)
      .mockRejectedValueOnce(Error('storage unavailable'));
    try {
      const burst = await Promise.allSettled([
        store.readChunk('a'),
        store.readChunk('a'),
        store.readChunk('b'),
        store.read('a'),
      ]);
      expect(burst.map((r) => r.status)).toEqual([
        'rejected',
        'rejected',
        'fulfilled',
        'fulfilled',
      ]);
      expect(read).toHaveBeenCalledTimes(3);
      await expect(store.readChunk('a')).resolves.toEqual(bytes);
      expect(read).toHaveBeenCalledTimes(4);
    } finally {
      store.onModuleDestroy();
    }
  });
  it('requires an encryption key and refuses cleartext endpoints in strict mode', () => {
    process.env.STORAGE_ENCRYPTION_KEY = '';
    expect(() => new StorageService()).toThrow('STORAGE_ENCRYPTION_KEY');
    process.env.STORAGE_ENCRYPTION_KEY = randomBytes(32).toString('hex');
    process.env.STRICT_DELIVERY = 'true';
    process.env.S3_ENDPOINT = 'http://storage.invalid';
    process.env.S3_ALLOW_HTTP = 'true';
    expect(() => new StorageService()).toThrow('HTTPS');
  });

  it('seals before upload and rejects plaintext, swaps and tampering', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const blobs = new Map<string, Buffer>();
    jest.spyOn(Bucket.prototype, 'put').mockImplementation(async (name, data) => {
      blobs.set(name, data);
    });
    jest.spyOn(Bucket.prototype, 'get').mockImplementation(async (name) => blobs.get(name)!);
    const store = new StorageService();
    expect(store.lastEvent.unavailable).toBe(0);
    const bytes = randomBytes(256);
    const id = await store.save(bytes);
    const sealed = blobs.get(id + '.zip')!;
    expect(sealed.includes(bytes)).toBe(false);
    expect(await store.read(id)).toEqual(bytes);
    blobs.set(id + '.zip', bytes);
    await expect(store.read(id)).rejects.toThrow('Unsealed');
    blobs.set('other.zip', sealed);
    await expect(store.read('other')).rejects.toThrow(InternalServerErrorException);
    sealed[sealed.length - 1] ^= 1;
    blobs.set(id + '.zip', sealed);
    await expect(store.read(id)).rejects.toThrow(InternalServerErrorException);
    expect(store.stats.unavailable).toBe(3);
    expect(store.lastEvent.unavailable).toBeGreaterThan(0);
    jest.spyOn(Bucket.prototype, 'put').mockRejectedValueOnce(new Error('Unavailable'));
    await expect(store.save(bytes)).rejects.toThrow('Unavailable');
    expect(store.stats.writeErrors).toBe(1);
    expect(store.lastEvent.writeErrors).toBeGreaterThan(0);
    store.onModuleDestroy();
  });
});

describe('metrics', () => {
  let app: INestApplication;
  afterEach(async () => app?.close());

  async function start(token: string) {
    process.env.METRICS_TOKEN = token;
    const module = await Test.createTestingModule({ imports: [PrismaModule, MetricsModule] })
      .overrideProvider(PrismaService)
      .useValue({
        statusReport: {
          groupBy: async () => [{ status: 'DeploymentFailed', _count: { _all: 4 } }],
        },
        event: { count: async () => 1 },
        delivery: {
          groupBy: async ({ _min }) =>
            _min
              ? [{ channel: 'webhook', _min: { createdAt: new Date(Date.now() - 60000) } }]
              : [{ channel: 'webhook', _count: { _all: 2 } }],
        },
      })
      .compile();
    app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
    return (await app.getUrl()) + '/metrics';
  }
  it('defaults to a disabled endpoint', async () => {
    expect((await fetch(await start(''))).status).toBe(404);
  });
  it('requires its own bearer token and exports only aggregate data', async () => {
    const token = randomBytes(32).toString('hex');
    const url = await start(token);
    expect((await fetch(url)).status).toBe(401);
    const before = Date.now();
    const response = await fetch(url, { headers: { authorization: 'Bearer ' + token } });
    expect(response.status).toBe(200);
    const report = await response.text();
    expect(report).toContain('codepush_reports_15m{status="DeploymentFailed"} 4');
    expect(report).toContain('codepush_auto_stops_15m 1');
    const sample = Number(report.match(/^codepush_server_time_seconds ([\d.]+)$/m)?.[1]);
    expect(sample).toBeGreaterThanOrEqual(before / 1000);
    expect(sample).toBeLessThanOrEqual(Date.now() / 1000);
    expect(report).toContain('codepush_delivery_failed{channel="webhook"} 2');
    expect(report).toMatch(/codepush_delivery_oldest_seconds\{channel="webhook"\} 6/);
    for (const event of ['failovers', 'unavailable', 'replicationErrors', 'sharedChunkReads']) {
      expect(report).toContain(`codepush_storage_events{event="${event}"} 0`);
    }
    expect(report).not.toContain(token);
  });
});

describe('storage boundaries', () => {
  it('applies the replica deadline after S3 headers arrive', async () => {
    const { createServer } = await import('node:http');
    const { seal } = await import('../src/packages/storage.service');
    const content = Buffer.from('registered source');
    const id = 'local-fixture';
    const raw = seal(Buffer.from(process.env.STORAGE_ENCRYPTION_KEY!, 'hex'), id, content);
    let primary = 0,
      replica = 0;
    let waitedForSocket = false;
    const service = createServer((req, res) => {
      res.writeHead(200, {
        'content-length': raw.length,
        'content-type': 'application/octet-stream',
      });
      if (req.url?.startsWith('/releases/')) {
        primary++;
        res.write(raw.subarray(0, 4));
        const timer = setTimeout(() => {
          waitedForSocket = true;
          res.destroy();
        }, 1800);
        res.on('close', () => clearTimeout(timer));
      } else {
        replica++;
        res.end(raw);
      }
    });
    await new Promise<void>((ready) => service.listen(0, '127.0.0.1', ready));
    const address = service.address() as { port: number };
    const endpoint = 'http://127.0.0.1:' + address.port;
    Object.assign(process.env, {
      AWS_ACCESS_KEY_ID: 'fixture',
      AWS_SECRET_ACCESS_KEY: 'fixture',
      AWS_EC2_METADATA_DISABLED: 'true',
      S3_ALLOW_HTTP: 'true',
      STRICT_DELIVERY: 'false',
      S3_ENDPOINT: endpoint,
      S3_REPLICA_ENDPOINT: endpoint,
      S3_REPLICA_BUCKET: 'secondary',
      REPLICA_READ_TIMEOUT_MS: '250',
    });
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const storage = new StorageService();
    try {
      expect(await storage.read(id)).toEqual(content);
      expect(primary).toBe(1);
      expect(replica).toBe(1);
      expect(waitedForSocket).toBe(false);
      expect(storage.stats.failovers).toBe(1);
    } finally {
      storage.onModuleDestroy();
      service.closeAllConnections();
      service.close();
    }
  });

  it('does not follow a linked file, read an unbounded file or count the primary twice', async () => {
    const { mkdtempSync, symlinkSync, writeFileSync, truncateSync, rmSync } =
      await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { Directory } = await import('../src/packages/directory');
    const scratch = mkdtempSync(join(tmpdir(), 'now-boundary-'));
    const dir = new Directory(scratch);
    const file = join(scratch, 'large.zip');
    try {
      writeFileSync(file, 'temporary');
      symlinkSync(file, join(scratch, 'link.zip'));
      await expect(dir.get('link.zip')).rejects.toThrow();
      truncateSync(file, 252 * 1024 * 1024);
      await expect(dir.get('large.zip')).rejects.toThrow('length');
      const alias = join(scratch, 'alias');
      symlinkSync(scratch, alias, 'dir');
      delete process.env.S3_BUCKET;
      process.env.PACKAGES_DIR = scratch;
      process.env.PACKAGES_REPLICA_DIR = alias;
      expect(() => new StorageService()).toThrow('distinct storage');
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});
