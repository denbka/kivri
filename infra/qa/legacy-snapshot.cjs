// SQLite fixture only. Restore an authenticated pre-inventory archive to a
// separate tmpfs directory and make sure unexpected entries fail closed.
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto');
const fs = require('node:fs');

process.umask(0o077);
const work = fs.mkdtempSync('/tmp/legacy-');
const target = fs.mkdtempSync('/data/legacy-');
const key = Buffer.from(process.env.BACKUP_ENCRYPTION_KEY, 'hex');
const original = fs.readFileSync('/backups/' + process.argv[2]);
const decipher = createDecipheriv('aes-256-gcm', key, original.subarray(0, 12));
decipher.setAuthTag(original.subarray(-16));
const archive = work + '/copy.tar';
fs.writeFileSync(
  archive,
  Buffer.concat([decipher.update(original.subarray(12, -16)), decipher.final()]),
);
const inventory = JSON.parse(execFileSync('tar', ['-xOf', archive, 'inventory.json']));
execFileSync('tar', ['--delete', '-f', archive, 'inventory.json']);

function check(action, failure, options = [], expected, input) {
  const name = 'codepush-1730000000001.ncp';
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const bytes = Buffer.concat([
    iv,
    cipher.update(fs.readFileSync(archive)),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  fs.writeFileSync('/backups/' + name, bytes, { flag: 'wx' });
  try {
    const result = spawnSync(process.execPath, ['backup.mjs', action, name, ...options], {
      encoding: 'utf8',
      input,
      env: {
        ...process.env,
        DATABASE_URL: 'file:' + target + '/target.db',
        PACKAGES_DIR: work + '/objects',
      },
    });
    if (expected) {
      const report = JSON.parse(result.stdout);
      assert.equal(result.status, expected.ok ? 0 : 1);
      for (const [field, value] of Object.entries(expected)) assert.equal(report[field], value);
      assert.equal(result.stdout.includes('/backups/'), false);
      assert(!fs.existsSync(work + '/objects') && !fs.existsSync(target + '/target.db'));
    } else if (failure) {
      assert.equal(result.status, 1);
      assert.match(result.stderr, failure);
    } else {
      assert.equal(result.status, 0);
      assert(fs.statSync(target + '/target.db').size > 0);
      assert(fs.readdirSync(work + '/objects').length > 0);
    }
  } finally {
    fs.unlinkSync('/backups/' + name);
  }
}

const guarded = ['--max-age-seconds', '900', '--json'];
const missing = 'codepush-1730000000002.ncp';
assert(!fs.existsSync('/backups/' + missing));
for (const options of [[], ['--json']]) {
  const result = spawnSync(process.execPath, ['backup.mjs', 'verify', missing, ...options], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert(
    ![missing, '/backups/', 'ENOENT'].some((value) =>
      (result.stdout + result.stderr).includes(value),
    ),
  );
  if (options.length) assert.equal(JSON.parse(result.stdout).error, 'backup_failed');
  else assert.match(result.stderr, /Check the backup/);
}
// Rename the authenticated copy to an unrelated timestamp. Only the inventory counts.
function withTime(startedAt, inspect) {
  fs.writeFileSync(work + '/inventory.json', JSON.stringify({ ...inventory, startedAt }));
  execFileSync('tar', ['-rf', archive, '-C', work, 'inventory.json']);
  inspect();
  execFileSync('tar', ['--delete', '-f', archive, 'inventory.json']);
}
withTime(inventory.startedAt, () => {
  const matched = [...guarded, '--match-report'];
  const originalReport = execFileSync(process.execPath, [
    'backup.mjs',
    'verify',
    process.argv[2],
    '--json',
  ]);
  // This is another authenticated archive with the same keys, payload and
  // snapshot time. Its verification belongs only to the original bytes.
  check('restore', null, matched, { ok: false, error: 'archive_changed' }, originalReport);
  for (const input of ['{}', 'x'.repeat(16385), 'not-json', '']) {
    check('restore', null, matched, { ok: false, error: 'report_invalid' }, input);
  }
  check('verify', null, matched, { ok: false, error: 'usage' });
  check('verify', null, guarded, {
    ok: true,
    snapshotStartedAt: new Date(inventory.startedAt).toISOString(),
  });
  for (const args of [
    ['--max-age-seconds', '0'],
    ['--max-age-seconds', '1e6'],
    ['--max-age-seconds', '1', '--max-age-seconds', '900'],
    ['--wrong'],
    ['--match-report', '--match-report'],
  ])
    check('restore', /Use save/, args);
});
for (const [time, error] of [
  [undefined, 'age_unknown'],
  [null, 'invalid_time'],
  [Date.now() - 3_600_000, 'expired'],
  [Date.now() + 3_600_000, 'clock_skew'],
])
  withTime(time, () => {
    for (const action of ['restore', 'verify'])
      check(action, null, guarded, { ok: false, error });
    if (time === undefined)
      check('verify', null, ['--json'], { ok: true, inventory: true, ageSeconds: null });
  });
check('verify', null, ['--json'], { ok: true, inventory: false, ageSeconds: null });
check('restore', null, guarded, { ok: false, error: 'age_unknown' });
for (const [time, data] of [
  [Date.now() + 3600000, original],
  [Date.now(), Buffer.alloc(20)],
]) {
  const name = '/backups/codepush-' + time + '.ncp';
  fs.writeFileSync(name, data, { flag: 'wx' });
  try {
    assert.equal(spawnSync(process.execPath, ['backup.mjs', 'health']).status, 1);
  } finally {
    fs.unlinkSync(name);
  }
}

fs.writeFileSync(target + '/target.db-wal', 'orphan');
check('restore', /empty database without sidecars/);
check('restore', null, ['--json'], { ok: false, error: 'database_not_empty' });
assert(!fs.existsSync(work + '/objects') && !fs.existsSync(target + '/target.db'));
fs.unlinkSync(target + '/target.db-wal');
check('restore');
fs.rmSync(target, { recursive: true });
fs.mkdirSync(work + '/packages');
fs.symlinkSync('../metadata', work + '/packages/link.zip');
execFileSync('tar', ['-rf', archive, '-C', work, 'packages/link.zip']);
check('verify', /Invalid backup object/);
fs.writeFileSync(work + '/extra', '');
execFileSync('tar', ['-rf', archive, '-C', work, 'extra']);
check('verify', /Invalid backup entry/);
fs.rmSync(work, { recursive: true });
