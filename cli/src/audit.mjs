import { openSync, closeSync, writeFileSync, readSync, fstatSync, constants } from 'node:fs';
import { api } from './config.mjs';
import { output } from './arguments.mjs';

function resumeFrom(file) {
  const stat = fstatSync(file);
  if (
    !stat.isFile() ||
    stat.nlink !== 1 ||
    (process.platform !== 'win32' && (stat.mode & 0o077 || stat.uid !== process.getuid()))
  )
    throw Error('Resume requires a private regular file owned by the exporter');
  if (!stat.size) return;
  const length = Math.min(stat.size, 16384);
  const bytes = Buffer.alloc(length);
  if (readSync(file, bytes, 0, length, stat.size - length) !== length || bytes[length - 1] !== 10)
    throw Error(
      'Incomplete audit row. Save the last complete ID and restart with --before ID in a new file.',
    );
  const row = JSON.parse(bytes.toString('utf8').trimEnd().split('\n').at(-1));
  if (!row.id || !row.createdAt || !row.status)
    throw Error('Missing a completed audit record at the end of the file');
  return row.id;
}

export async function audit(flags) {
  const limit = Number(flags.limit ?? (flags.export ? 500 : 100));
  if (!Number.isInteger(limit) || limit < 1 || limit > 500)
    throw Error('Use a limit from 1 through 500');
  if (flags.resume && (!flags.export || flags.before))
    throw Error('Use --resume with --export and without --before');
  let before = flags.before;
  const page = () => {
    const query = new URLSearchParams({ limit: String(limit) });
    if (before) query.set('before', before);
    if (flags.after) query.set('after', flags.after);
    return api('management/audit?' + query);
  };
  if (!flags.export) return output(await page());
  const file = flags.resume
    ? openSync(flags.export, constants.O_RDWR | constants.O_APPEND | (constants.O_NOFOLLOW ?? 0))
    : openSync(flags.export, 'wx', 0o600);
  let count = 0,
    newest;
  try {
    if (flags.resume) before = resumeFrom(file);
    for (;;) {
      const rows = await page();
      if (!rows.length) break;
      if (rows.at(-1).id === before) throw Error('Server did not advance the audit cursor');
      for (const row of rows) {
        // A management request can still be in flight. Never advance past it
        // or silently send status 0 to a downstream compliance system.
        if (!row.status)
          throw Error(
            'Audit event ' +
              row.id +
              ' is still open. Retry with --resume after its status is reconciled.',
          );
        writeFileSync(file, JSON.stringify(row) + '\n');
        newest ??= row.id;
        before = row.id;
        count++;
      }
      if (rows.length < limit) break;
    }
  } finally {
    closeSync(file);
  }
  return output({ path: flags.export, count, unresolved: 0, newest, before });
}
