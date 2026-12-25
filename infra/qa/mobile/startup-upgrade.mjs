// Manipulate only temporary timer sources. Installation is always a separate
// operator step on the same pair of disposable simulator and emulator targets.
import assert from 'node:assert/strict';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { provisionExample } from './example.mjs';

const builds = ['ios/CodePushExample.xcodeproj/project.pbxproj', 'android/app/build.gradle'];
const hosts = [
  'ios/CodePushExample/AppDelegate.swift',
  'android/app/src/main/java/com/codepushexample/MainApplication.kt',
];
const profile = 'nowpush.config.json';
const keystore = 'android/app/debug.keystore';
const read = (project, name) => readFileSync(join(project.app, name), 'utf8');
const write = (project, name, data) => writeFileSync(join(project.app, name), data);

function change(project, name, from, to) {
  const original = read(project, name);
  assert(original.includes(from), 'Check fixture ' + name);
  write(project, name, original.replaceAll(from, to));
}

export async function deviceUpgrade(sandbox, projects, platforms) {
  const sessions = new Map();
  for (const [channel, project] of Object.entries(projects)) {
    for (const name of builds)
      change(project, name, 'dev.nowpush.timerfixture', 'dev.kivri.upgrade.' + channel);
    sessions.set(
      channel,
      await provisionExample(sandbox, project, platforms, 'Upgrade-' + channel),
    );
  }

  const { previous, current } = projects;
  const originals = new Map([profile, ...hosts].map((name) => [name, read(current, name)]));
  const stats = async () => {
    const reports = {};
    for (const [name, session] of sessions) reports[name] = await session.stats();
    return reports;
  };

  let step = 'publish';
  return async (command) => {
    if (command === 'stats') return stats();
    if (step === 'publish' && /^release (previous|current) (ios|android)$/.test(command)) {
      const [, channel, platform] = command.split(' ');
      const session = sessions.get(channel);
      const rows = (await session.stats())[platform];
      assert(rows.length < 3, 'All releases are already approved on this target.');
      if (rows.length)
        assert(
          rows.at(-1).status.includes('DeploymentSucceeded'),
          'Confirm the last launch first.',
        );
      return session.next(platform);
    }
    if (step === 'publish' && command === 'reuse') {
      const reports = await stats();
      for (const pair of Object.values(reports))
        for (const rows of Object.values(pair))
          assert(
            rows.length === 3 && rows.every((r) => r.status.includes('DeploymentSucceeded')),
            'Confirm v1, v2 and the signed rollback on both SDKs first.',
          );
      // Android replacements must be signed with the same disposable key.
      copyFileSync(join(previous.app, keystore), join(current.app, keystore));
      for (const name of builds)
        change(current, name, 'dev.kivri.upgrade.current', 'dev.kivri.upgrade.previous');
      for (const name of [profile, ...hosts]) write(current, name, read(previous, name));
      step = 'fresh';
      return 'Rebuild current for the previous ID and runtime. Expect embedded only.';
    }
    if (step === 'fresh' && command === 'fresh') {
      for (const [name, data] of originals) write(current, name, data);
      step = 'changed';
      return 'Rebuild current for the previous ID and the new runtime. Expect signed v3.';
    }
    if (step === 'changed' && command === 'changed') {
      const { current: pair } = await stats();
      for (const rows of Object.values(pair))
        assert.equal(
          rows.at(-1).confirmed,
          2,
          'Confirm v3 on the replacement installation first.',
        );
      change(current, builds[0], 'MARKETING_VERSION = 1.0.0;', 'MARKETING_VERSION = 1.1.0;');
      change(current, builds[1], 'versionName "1.0.0"', 'versionName "1.1.0"');
      step = 'restore';
      return 'Rebuild current with a changed native version. Expect embedded only.';
    }
    if (step === 'restore' && command === 'restore') {
      change(current, builds[0], 'MARKETING_VERSION = 1.1.0;', 'MARKETING_VERSION = 1.0.0;');
      change(current, builds[1], 'versionName "1.1.0"', 'versionName "1.0.0"');
      step = 'done';
      return 'Rebuild current with the original version. Expect preserved v3 offline.';
    }
    return (
      'Available now: stats, quit' +
      (step === 'publish'
        ? ', release previous|current ios|android, reuse'
        : step === 'done'
          ? ''
          : ', ' + step)
    );
  };
}
