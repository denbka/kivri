import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { isolated } from './fixtures/isolated.mjs';

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));

// E2E PIN-01 PIN-02 PIN-03 PIN-04 PIN-05 PIN-06 PIN-07 PIN-08 PIN-09
test('set up a split binary, overlap team pins and check the profile before signing', async (t) => {
  const { put, signer, appKey, config, manage, options } = await isolated(t);
  const target = ['Wallet', 'Prod'];
  const runtime = 'ios-split-1';
  const team = signer('practice');
  const previous = signer('old-team');
  const retiredConfig = signer('old-config');
  const policy = (key = team, owner = 'practice') => ({
    mode: 'split',
    platform: 'ios',
    hostTeam: 'platform',
    contract: '1.0.0',
    modules: { training: { team: owner, publicKey: key.publicKey } },
  });
  const current = ['--policy', '@' + put('policy.json', policy())];
  const old = ['--previous-policy', '@' + put('old.json', policy(previous))];
  const mobile = ['-p', 'ios', '--project-dir', 'mobile', '--runtime', runtime];
  const profile = 'mobile/nowpush.config.json';
  mkdirSync('mobile/ios/App', { recursive: true });
  mkdirSync('mobile/ios/App.xcodeproj', { recursive: true });
  mkdirSync('mobile/node_modules/@kivri/react-native-sdk', { recursive: true });
  const sdk = (options = {}) => {
    const version = '0.1.1';
    put('mobile/node_modules/@kivri/react-native-sdk/package.json', {
      name: '@kivri/react-native-sdk',
      version,
      nowPush: { deviceApi: true, split: true, configKeyOverlap: true, ...options },
    });
    put('mobile/package.json', { dependencies: { '@kivri/react-native-sdk': version } });
  };
  sdk();
  put('mobile/ios/App.xcodeproj/project.pbxproj', 'MARKETING_VERSION = 1.0.0;');
  put(
    'mobile/ios/App/AppDelegate.swift',
    `import React
class AppDelegate {
  override func bundleURL() -> URL? {
    #if DEBUG
    return debugURL()
    #else
    return Bundle.main.url(forResource: "main", withExtension: "jsbundle")
    #endif
  }
}`,
  );
  const setup = (...args) =>
    manage(
      'init',
      ...target,
      ...mobile,
      '-t',
      '1.0.0',
      '--server',
      'https://ota.example.org',
      '--deployment-key=' + options.deploymentKey,
      '--public-key',
      appKey.pem,
      '--config-public-key',
      config.pem,
      '--previous-config-public-key',
      retiredConfig.pem,
      ...args,
    );
  const doctor = (...args) => manage('doctor', ...target, ...mobile, '--strict', ...args);

  assert.equal((await setup(...current, ...old, '--dry-run')).changes.length, 2);
  assert(!existsSync(profile));
  await assert.rejects(setup(...current, '--module-contract', '2.0.0'), /host contract/);
  await assert.rejects(
    setup('--policy', JSON.stringify({ ...policy(), platform: 'android' })),
    /split policy/,
  );
  await assert.rejects(
    setup(...current, '--previous-policy', JSON.stringify(policy(previous, 'other'))),
    /same split host/,
  );
  await assert.rejects(setup(...old), /with --policy/);
  for (const key of [appKey, config, retiredConfig])
    await assert.rejects(setup('--policy', JSON.stringify(policy(key))), /separate keys/);
  await assert.rejects(
    setup('--policy', JSON.stringify(policy({ publicKey: team.privateKey }))),
    /SPKI/,
  );
  assert(!existsSync(profile));

  await setup(...current, ...old);
  const { ios } = read(profile);
  assert.equal(ios.moduleContract, '1.0.0');
  assert.deepEqual(ios.moduleKeys.training, [team.publicKey, previous.publicKey]);
  assert.equal(ios.configPublicKeys[0].trim(), retiredConfig.publicKey);
  assert.deepEqual((await setup(...current, ...old)).changes, []);
  assert((await doctor(...current)).ok);
  assert((await doctor('--policy', '@old.json')).ok);
  await assert.rejects(doctor('--module-contract', '2.0.0'), /host contract/);
  await assert.rejects(
    doctor('--policy', JSON.stringify(policy(signer('untrusted')))),
    /not trusted/,
  );
  for (const feature of ['split', 'configKeyOverlap']) {
    sdk({ [feature]: false });
    await assert.rejects(doctor(...current), /SDK supporting/);
  }
  sdk();

  const module = (action, ...args) => [
    'module',
    action,
    ...target,
    '--runtime',
    runtime,
    ...args,
  ];
  await manage(...module('policy'), ...current, '--revision', '0');
  await manage(
    ...module('publish', 'training'),
    ...current,
    '-k',
    team.key,
    '--version',
    '1.0.0',
    '--file',
    put('screen.js', 'module.exports="training"'),
    '--out',
    'team.json',
  );
  const artifact = read('team.json');
  const forward = (...args) => manage(...module('upload'), '--artifact', '@team.json', ...args);
  await assert.rejects(forward('--policy', '@old.json'), /Untrusted module proof/);
  put('team.json', {
    ...artifact,
    source: Buffer.from('module.exports=false').toString('base64'),
  });
  await assert.rejects(forward(), /Corrupt module/);
  put('team.json', 'PRIVATE-INPUT-MARKER{');
  await assert.rejects(
    forward(),
    (e) => e.message.includes('Invalid JSON') && !e.message.includes('PRIVATE-INPUT-MARKER'),
  );
  put('team.json', artifact);
  await forward(...current);
  await manage(...module('plan'), '--set', '{"training":"1.0.0"}', '--out', 'lock.json');
  mkdirSync('host');
  put('host/main.jsbundle', 'globalThis.host=true;');
  const sign = (...args) =>
    manage(
      ...module('release'),
      ...current,
      '--lock',
      '@lock.json',
      '--input',
      'host',
      '--project-dir',
      'mobile',
      '-t',
      '1.0.0',
      '-k',
      appKey.key,
      '--sequence',
      '1',
      ...args,
    );
  assert((await sign('--dry-run', '--strict')).ok);
  const fail = (change, error) => {
    put(profile, { ios: { ...ios, ...change } });
    return assert.rejects(sign('--out', 'bad.zip'), error);
  };
  await fail({ moduleKeys: { training: [previous.publicKey] } }, /not trusted/);
  await fail({ moduleContract: '2.0.0' }, /host contract/);
  await fail({ moduleContract: undefined, moduleKeys: undefined }, /delivery mode/);
  await fail({ runtime: 'other' }, /target app/);
  await fail(
    { publicKey: previous.publicKey, moduleKeys: { training: [team.publicKey] } },
    /release key is not trusted/,
  );
  assert(!existsSync('bad.zip'));
  put(profile, { ios });
  assert.equal((await sign('--out', 'signed.zip')).path, 'signed.zip');
  assert.equal((await manage('ls', ...target)).length, 0);
});
