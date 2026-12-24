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
execFileSync('tar', ['--delete', '-f', archive, 'inventory.json']);

function check(action, failure) {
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
    const result = spawnSync(process.execPath, ['backup.mjs', action, name], {
      encoding: 'utf8',
      env: {
        ...process.env,
        DATABASE_URL: 'file:' + target + '/target.db',
        PACKAGES_DIR: work + '/objects',
      },
    });
    if (failure) {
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

fs.writeFileSync(target + '/target.db-wal', 'orphan');
check('restore', /empty database without sidecars/);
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
