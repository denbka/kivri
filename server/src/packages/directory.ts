import { mkdir, open, readdir, rename, stat, statfs, unlink, writeFile } from 'node:fs/promises';
import { constants, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

// A confirmed empty object is repairable. An interrupted read is not.
export class EmptyObjectError extends Error {
  constructor() {
    super('Empty storage object');
  }
}

// Resolve existing ancestors even when the last directory is created lazily.
function canonical(root: string): string {
  const path = resolve(root);
  try {
    return realpathSync.native(path);
  } catch (error) {
    if (error.code !== 'ENOENT' || dirname(path) === path) throw error;
    return join(canonical(dirname(path)), basename(path));
  }
}

export function sameDirectory(first: string, second: string) {
  const a = canonical(first),
    b = canonical(second);
  if (a === b) return true;
  const left = statSync(a, { throwIfNoEntry: false, bigint: true });
  const right = statSync(b, { throwIfNoEntry: false, bigint: true });
  return left && right && left.ino !== 0n && left.dev === right.dev && left.ino === right.ino;
}

// Same immutable object interface as Bucket, with an atomic local commit.
export class Directory {
  constructor(private readonly root: string) {}
  async capacity() {
    let path = resolve(this.root);
    while (!statSync(path, { throwIfNoEntry: false }) && path !== dirname(path))
      path = dirname(path);
    const info = await statfs(path);
    return { totalBytes: info.bsize * info.blocks, freeBytes: info.bsize * info.bavail };
  }

  async put(name: string, data: Buffer) {
    await mkdir(this.root, { recursive: true });
    const path = join(this.root, name);
    const tmp = path + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(tmp, data, { mode: 0o600, flag: 'wx' });
      await rename(tmp, path);
    } finally {
      await unlink(tmp).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
  }
  async get(name: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
    const file = await open(join(this.root, name), flags);
    try {
      const info = await file.stat();
      if (info.isFile() && info.size === 0) throw new EmptyObjectError();
      if (!info.isFile() || info.size > 251 * 1024 * 1024)
        throw new Error('Invalid object length');
      // Read only the size verified on this open descriptor.
      const bytes = Buffer.allocUnsafe(info.size);
      let offset = 0;
      while (offset < bytes.length) {
        signal?.throwIfAborted();
        const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, null);
        if (!bytesRead) throw new Error('Incomplete storage response');
        offset += bytesRead;
      }
      signal?.throwIfAborted();
      return bytes;
    } finally {
      await file.close();
    }
  }
  async remove(name: string) {
    try {
      await unlink(join(this.root, name));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  async *inventory() {
    const items = await readdir(this.root, { withFileTypes: true }).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const entry of items) {
      if (!entry.isFile()) continue;
      const { mtime, size } = await stat(join(this.root, entry.name));
      yield { name: entry.name, modified: mtime, size };
    }
  }
  close() {}
}
