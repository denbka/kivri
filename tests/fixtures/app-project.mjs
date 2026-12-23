import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isolated } from './isolated.mjs';

const cli = fileURLToPath(new URL('../../cli/bin/kivri.mjs', import.meta.url));
export const read = (file) => readFileSync(file, 'utf8');

export async function appProject(t) {
  const box = await isolated(t);
  const { dir, put, scoped, options, appKey, config, server } = box;
  const root = join(dir, 'mobile');
  for (const folder of [
    'ios',
    'node_modules/@kivri/react-native-sdk',
    'node_modules/react-native',
    'build',
  ])
    mkdirSync(join(root, folder), { recursive: true });
  const app = (path, data) => put(join('mobile', path), data);

  app('package.json', { dependencies: { '@kivri/react-native-sdk': '0.1.1' } });
  app('node_modules/@kivri/react-native-sdk/package.json', {
    name: '@kivri/react-native-sdk',
    version: '0.1.1',
    nowPush: { deviceApi: true },
  });
  app(
    'ios/AppDelegate.swift',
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
  app(
    'node_modules/react-native/cli.js',
    `
    const fs = require('node:fs');
    const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
    if (process.argv[2] !== 'bundle' || arg('--dev') !== 'false' ||
      Object.keys(process.env).some(k => k.startsWith('CODEPUSH_'))) process.exit(1);
    fs.writeFileSync(arg('--bundle-output'), 'global.build=' + JSON.stringify(arg('--platform') + '/' + arg('--entry-file')));
  `,
  );
  app('build/main.jsbundle', 'global.prepared=true;');

  const token = await scoped('publish', 'ci');
  const env = {
    PATH: process.env.PATH,
    HOME: dir,
    USERPROFILE: dir,
    TMPDIR: dir,
    CODEPUSH_SERVER_URL: server,
    CODEPUSH_ACCESS_KEY: token,
  };
  async function terminal(...args) {
    const { stdout, stderr, code } = await promisify(execFile)(process.execPath, [cli, ...args], {
      cwd: root,
      env,
      timeout: 15000,
    }).catch((error) => error);
    for (const secret of [
      appKey.key,
      token,
      env.CODEPUSH_ACCESS_KEY,
      options.deploymentKey,
      'BEGIN PRIVATE KEY',
    ])
      assert(
        !secret || !(stdout + stderr).includes(secret),
        'CLI exposed a signing path or credential',
      );
    if (code) throw new Error(stderr || stdout);
    return stdout;
  }

  async function run(...args) {
    return JSON.parse(await terminal(...args, '--json'));
  }

  await run(
    'init',
    'Wallet',
    'Prod',
    '-p',
    'ios',
    '-t',
    '1.0.0',
    '--runtime',
    'ios-1',
    '--server',
    'https://updates.example.org',
    '--deployment-key=' + options.deploymentKey,
    '--public-key',
    appKey.pem,
    '--config-public-key',
    config.pem,
  );
  const profile = join(root, 'nowpush.config.json');
  return { ...box, env, run, terminal, app, root, profile };
}
