import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const read = (file) => readFileSync(file, 'utf8');
const json = (file) => JSON.parse(read(file));

// E2E LIC-01
test('license notices, package manifests, lockfiles and CocoaPods agree', () => {
  const root = read('LICENSE');
  assert.match(root, /^FSL-1\.1-Apache-2\.0$/m);
  assert.match(root, /## Grant of Future License/);
  const holder = root.match(/^Copyright (\d{4} .+)$/m)?.[1];
  assert(holder, 'Missing copyright notice in LICENSE');
  const mit = read('sdk/LICENSE');
  assert(mit.startsWith('MIT License\n\nCopyright (c) ' + holder + '\n'));
  assert.match(mit, /Permission is hereby granted, free of charge/);
  assert.match(
    read('sdk/NowPush.podspec'),
    /s\.license = \{ :type => 'MIT', :file => 'LICENSE' \}/,
  );

  const workspace = json('package.json').workspaces;
  for (const dir of ['.', ...workspace, 'site', 'site/mcp', 'sdk', 'example']) {
    const license = ['sdk', 'cli', 'example'].includes(dir) ? 'MIT' : 'FSL-1.1-ALv2';
    const member = workspace.includes(dir);
    const lock = json(join(member ? '.' : dir, 'package-lock.json'));
    assert.equal(json(join(dir, 'package.json')).license, license, dir);
    assert.equal(lock.packages[member ? dir : ''].license, license, dir);
    if (license === 'MIT') assert.equal(read(join(dir, 'LICENSE')), mit, dir);
  }
});
