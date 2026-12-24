import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

const read = (file) => readFileSync(file, 'utf8');

// A checksum alone also accepts a previous package with the same version.
export function checkPackageLicense(project, archive, source = read) {
  const input = Buffer.isBuffer(archive) ? archive : undefined;
  const member = (name) =>
    execFileSync('tar', ['-xzOf', input ? '-' : archive, 'package/' + name], {
      input,
      encoding: 'utf8',
    });
  // A mismatch should never dump the lockfile or service source into a CI log.
  const match = (name, path, message) => assert(member(name) === source(path), message);
  const pkg = JSON.parse(member('package.json'));
  const expected = JSON.parse(source(posix.join(project, 'package.json')));
  assert.equal(pkg.name, expected.name, 'Wrong package for ' + project);
  assert.equal(pkg.version, expected.version, 'Wrong version for ' + project);
  assert.equal(pkg.license, 'MIT', 'Repack ' + project + ' with MIT metadata');
  match('LICENSE', posix.join(project, 'LICENSE'), 'Repack ' + project);
  if (project === 'sdk') {
    match('NowPush.podspec', 'sdk/NowPush.podspec', 'Repack the SDK');
    const notice = 'android/src/main/assets/kivri-sdk/NOTICE.txt';
    match(notice, posix.join(project, notice), 'Include Android dependency notices');
  }
  if (project === 'cli') {
    match('local/LICENSE', 'LICENSE', 'Include the local server license');
    match('local/admin/dist/LICENSE.txt', 'LICENSE', 'Include the Console license');
    match('local/workspace.lock', 'package-lock.json', 'Repack the local workspace');
    match('local/scripts/local-service.mjs', 'src/local-service.mjs', 'Repack the local service');
  }
}

export function checkSiteLicenses(output) {
  for (const [file, source] of [
    ['FSL-1.1-ALv2.txt', 'LICENSE'],
    ['MIT.txt', 'cli/LICENSE'],
    ['Apache-2.0.txt', 'LICENSES/Apache-2.0.txt'],
  ]) {
    assert.equal(read(join(output, 'licenses', file)), read(source), 'Rebuild ' + output);
  }
  assert(read(join(output, 'third-party-licenses.txt')).includes('@astrojs/starlight'));
}
