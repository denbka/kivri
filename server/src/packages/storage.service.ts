import {
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Bucket } from '../infra/bucket';
import { Directory, EmptyObjectError, sameDirectory } from './directory';
import { join } from 'path';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'crypto';

/**
 * Immutable release archives and chunks on local disk or in a private bucket.
 *
 * With STORAGE_ENCRYPTION_KEY set, every blob is sealed with AES-256-GCM:
 *
 *   "NCPE1" | iv (12) | tag (16) | ciphertext
 *
 * The blobId is bound in as additional authenticated data, so a file that was
 * edited, truncated, or swapped for another blob on the volume fails to open.
 * Legacy local plaintext blobs are readable only outside strict mode.
 */

const MAGIC = Buffer.from('NCPE1');
const IV_LEN = 12;
const TAG_LEN = 16;

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly key = loadKey(process.env.STORAGE_ENCRYPTION_KEY);
  private readonly primary: Directory | Bucket;
  private readonly replica?: Directory | Bucket;
  private readonly timeout = Number(process.env.REPLICA_READ_TIMEOUT_MS || 5000);
  private readonly pendingChunks = new Map<string, Promise<Buffer>>();
  readonly stats = {
    failovers: 0,
    unavailable: 0,
    replicationErrors: 0,
    writeErrors: 0,
    sharedChunkReads: 0,
  };
  readonly lastEvent = { ...this.stats };

  private record(event: keyof typeof this.stats) {
    this.stats[event]++;
    this.lastEvent[event] = Math.floor(Date.now() / 1000);
  }

  constructor() {
    const { PACKAGES_DIR, S3_BUCKET, S3_REPLICA_BUCKET, PACKAGES_REPLICA_DIR } = process.env;
    const dir = PACKAGES_DIR || join(process.cwd(), 'data', 'packages');
    if ((S3_BUCKET || S3_REPLICA_BUCKET || PACKAGES_REPLICA_DIR) && !this.key)
      throw new Error('S3 and replicas require STORAGE_ENCRYPTION_KEY');
    if (!Number.isInteger(this.timeout) || this.timeout < 100 || this.timeout > 60000)
      throw new Error('REPLICA_READ_TIMEOUT_MS must be 100..60000');
    if (S3_REPLICA_BUCKET && PACKAGES_REPLICA_DIR)
      throw new Error('Choose a single replica store');
    if (
      (S3_BUCKET && S3_BUCKET === S3_REPLICA_BUCKET) ||
      (!S3_BUCKET && PACKAGES_REPLICA_DIR && sameDirectory(dir, PACKAGES_REPLICA_DIR))
    )
      throw new Error('Use distinct storage locations');
    this.primary = S3_BUCKET ? new Bucket(S3_BUCKET) : new Directory(dir);
    if (S3_REPLICA_BUCKET) this.replica = new Bucket(S3_REPLICA_BUCKET, true);
    if (PACKAGES_REPLICA_DIR) this.replica = new Directory(PACKAGES_REPLICA_DIR);
  }

  onModuleDestroy() {
    this.primary.close();
    this.replica?.close();
  }

  async capacity() {
    if (!(this.primary instanceof Directory)) return null;
    return this.primary.capacity().catch(() => null);
  }

  get encrypted() {
    return !!this.key;
  }
  get replicated() {
    return !!this.replica;
  }
  private store(side: 'primary' | 'replica') {
    const store = side === 'primary' ? this.primary : this.replica;
    if (!store) throw new Error('Replica is not configured');
    return store;
  }

  inventory(side: 'primary' | 'replica') {
    return this.store(side).inventory();
  }

  private filename(blobId: string): string {
    if (!/^[a-zA-Z0-9-]+$/.test(blobId)) throw new NotFoundException('package blob not found');
    return blobId + '.zip';
  }

  async save(buffer: Buffer): Promise<string> {
    const blobId = randomUUID();
    const name = this.filename(blobId);
    const raw = this.key ? seal(this.key, blobId, buffer) : buffer;
    try {
      await this.primary.put(name, raw);
    } catch (error) {
      this.record('writeErrors');
      throw error;
    }
    if (this.replica) {
      try {
        await this.replica.put(name, raw);
      } catch (error) {
        this.record('replicationErrors');
        // No release or artifact may reference a half-written pair.
        await Promise.allSettled([this.primary.remove(name), this.replica.remove(name)]);
        throw error;
      }
    }
    return blobId;
  }

  // Only immutable device chunks can share a read. Each request still looks
  // up the current blob and checks its expected hash before sending any bytes.
  async readChunk(blobId: string): Promise<Buffer> {
    const pending = this.pendingChunks.get(blobId);
    if (pending) {
      this.record('sharedChunkReads');
      return pending;
    }

    // Keep a fixed bound on the index even if every request is for a
    // different chunk. Never cache resolved bytes, failures or missing blobs.
    const read = this.read(blobId);
    if (this.pendingChunks.size >= 256) return read;
    this.pendingChunks.set(blobId, read);
    try {
      return await read;
    } finally {
      this.pendingChunks.delete(blobId);
    }
  }

  async read(blobId: string): Promise<Buffer> {
    try {
      return await this.readFrom(
        'primary',
        blobId,
        this.replica ? AbortSignal.timeout(this.timeout) : undefined,
      );
    } catch (primaryError) {
      if (!this.replica) {
        this.record('unavailable');
        throw primaryError;
      }
      try {
        const bytes = await this.readFrom('replica', blobId);
        this.record('failovers');
        if (this.stats.failovers === 1)
          this.logger.warn('Serving authenticated blobs from secondary storage');
        return bytes;
      } catch (secondaryError) {
        this.record('unavailable');
        if (
          primaryError instanceof NotFoundException &&
          secondaryError instanceof NotFoundException
        )
          throw primaryError;
        throw new InternalServerErrorException('No verified copy available');
      }
    }
  }

  async readFrom(
    side: 'primary' | 'replica',
    blobId: string,
    signal?: AbortSignal,
    requireSealed = false,
  ) {
    const name = this.filename(blobId);
    let raw: Buffer;
    try {
      raw = await this.store(side).get(name, signal);
    } catch (error) {
      if (error instanceof EmptyObjectError)
        throw new InternalServerErrorException('Empty storage object');
      if (error.code === 'ENOENT' || error.name === 'NoSuchKey')
        throw new NotFoundException('package blob not found');
      throw error;
    }
    if (!raw.subarray(0, MAGIC.length).equals(MAGIC)) {
      if (
        requireSealed ||
        this.primary instanceof Bucket ||
        this.replica ||
        process.env.STRICT_DELIVERY === 'true'
      )
        throw new InternalServerErrorException('Unsealed blob');
      return raw;
    }

    if (!this.key) {
      throw new InternalServerErrorException(
        'blob is encrypted but STORAGE_ENCRYPTION_KEY is not configured',
      );
    }
    try {
      return open(this.key, blobId, raw);
    } catch {
      this.logger.error(`blob ${blobId} failed authentication — tampered or wrong key`);
      throw new InternalServerErrorException('package blob failed integrity check');
    }
  }

  // The offline repair command verifies plaintext against the DB digest first.
  async replace(side: 'primary' | 'replica', blobId: string, plain: Buffer) {
    if (!this.key || !this.replica) throw new Error('Repair requires encrypted replicas');
    await this.store(side).put(this.filename(blobId), seal(this.key, blobId, plain));
  }

  async remove(blobId: string) {
    const name = this.filename(blobId);
    await Promise.all([this.primary.remove(name), this.replica?.remove(name)]);
  }
}

function loadKey(raw: string | undefined): Buffer | null {
  if (!raw) return null;
  const value = raw.trim();
  const key = /^[0-9a-f]{64}$/i.test(value)
    ? Buffer.from(value, 'hex')
    : Buffer.from(value, 'base64');
  if (key.length !== 32) {
    throw new Error(
      'STORAGE_ENCRYPTION_KEY must be 32 bytes (64 hex chars or base64), e.g. `openssl rand -hex 32`',
    );
  }
  return key;
}

export function seal(key: Buffer, blobId: string, plain: Buffer): Buffer {
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(blobId));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]);
}

export function open(key: Buffer, blobId: string, sealed: Buffer): Buffer {
  let off = MAGIC.length;
  const iv = sealed.subarray(off, (off += IV_LEN));
  const tag = sealed.subarray(off, (off += TAG_LEN));
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(blobId));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(sealed.subarray(off)), decipher.final()]);
}
