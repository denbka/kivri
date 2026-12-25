import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
} from 'node:fs';
import { join } from 'node:path';

export class ProfileError extends Error {}

function newest(dir) {
  const name = readdirSync(dir)
    .filter((entry) => /^codepush-\d{13}\.ncp$/.test(entry))
    .sort()
    .at(-1);
  if (!name || Number(name.slice(9, 22)) > Date.now()) throw Error();
  return join(dir, name);
}

// Check the encrypted bytes on this host without loading an entire backup
// into RAM. The backup worker authenticates it separately during restore.
export function matchLatest(dir, expected) {
  let fd;
  try {
    const file = newest(dir);
    if (!lstatSync(file).isFile()) throw Error();
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const before = fstatSync(fd);
    if (!before.isFile() || before.size <= 28 || !Number.isSafeInteger(before.size))
      throw Error();
    const hash = createHash('sha256');
    const bytes = Buffer.alloc(256 * 1024);
    let remaining = before.size;
    while (remaining) {
      const count = readSync(fd, bytes, 0, Math.min(remaining, bytes.length), null);
      if (!count) throw Error();
      hash.update(bytes.subarray(0, count));
      remaining -= count;
    }
    const after = lstatSync(newest(dir));
    if (
      ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].some((key) => before[key] !== after[key]) ||
      hash.digest('hex') !== expected
    )
      throw Error();
  } catch {
    throw new ProfileError(
      'The latest local backup is missing, changed or different from this report. Run backup verify latest again on this host.',
    );
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function readInput(file, max, privateFile = false) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > max) throw Error();
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const actual = fstatSync(fd);
    if (actual.dev !== stat.dev || actual.ino !== stat.ino || actual.size > max) throw Error();
    if (
      privateFile &&
      (actual.nlink !== 1 ||
        (process.geteuid && (actual.uid !== process.geteuid() || actual.mode & 0o077)))
    ) {
      throw new ProfileError(
        'Use a private environment file owned by this account without links or group and public access (0600)',
      );
    }
    return readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
}
