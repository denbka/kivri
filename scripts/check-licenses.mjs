import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (file) => readFileSync(file, 'utf8');

// A checksum alone also accepts a previous package with the same version.
export function checkPackageLicense(project, archive) {
  const member = (name) =>
    execFileSync('tar', ['-xzOf', archive, 'package/' + name], { encoding: 'utf8' });
  const pkg = JSON.parse(member('package.json'));
  const expected = JSON.parse(read(join(project, 'package.json')));
  assert.equal(pkg.name, expected.name, 'Wrong package for ' + project);
  assert.equal(pkg.version, expected.version, 'Wrong version for ' + project);
  assert.equal(pkg.license, 'MIT', 'Repack ' + project + ' with MIT metadata');
  assert.equal(member('LICENSE'), read(join(project, 'LICENSE')), 'Repack ' + project);
  if (project === 'sdk') {
    assert.equal(member('NowPush.podspec'), read('sdk/NowPush.podspec'), 'Repack the SDK');
    const notice = 'android/src/main/assets/kivri-sdk/NOTICE.txt';
    assert.equal(
      member(notice),
      read(join(project, notice)),
      'Include Android dependency notices',
    );
  }
  if (project === 'cli') {
    assert.equal(member('local/LICENSE'), read('LICENSE'), 'Include the local server license');
    assert.equal(
      member('local/admin/dist/LICENSE.txt'),
      read('LICENSE'),
      'Include the Console license',
    );
    assert.equal(
      member('local/workspace.lock'),
      read('package-lock.json'),
      'Repack the local workspace',
    );
    assert.equal(member('local/scripts/local-service.mjs'), read('src/local-service.mjs'));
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
