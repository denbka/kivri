// Start from the empty Console, without touching any real login or native project.
import { randomUUID } from 'node:crypto';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { createSandbox } from '../../../src/sandbox.mjs';
import { prepare } from './prepare.mjs';
import { timerDevices } from './timer-devices.mjs';

const args = process.argv.slice(2);
const afterReady = args.includes('--after-ready');
const drill = afterReady ? '--after-ready' : '--recovery';
const recovery = args.includes(drill);
if (recovery) args.splice(args.indexOf(drill), 1);
const [platform = 'both', ...rest] = args;
if (rest.length || !['ios', 'android', 'both'].includes(platform))
  throw Error('Usage: npm run demo:project -- ios|android|both [--recovery|--after-ready]');
const platforms = platform === 'both' ? ['ios', 'android'] : [platform];

// Xcode can replace HOME in script phases. Redirect only the disposable
// sample's build helper and the app-local CLI, including launches from npx.
function isolate({ app, cli }, home, server, keyFile) {
  const isolateHome =
    'process.env.HOME = process.env.USERPROFILE = ' + JSON.stringify(home) + ';\n';
  const capture = join(app, 'node_modules/@kivri/react-native-sdk/scripts/capture.mjs');
  writeFileSync(capture, isolateHome + readFileSync(capture, 'utf8'));
  const launcher = join(app, 'node_modules/.bin/kivri');
  writeFileSync(
    launcher,
    [
      '#!/usr/bin/env node',
      isolateHome,
      "for (const name of Object.keys(process.env)) if (name.startsWith('CODEPUSH_')) delete process.env[name];",
      'process.env.CODEPUSH_SERVER_URL = ' + JSON.stringify(server + '/api') + ';',
      "import('node:fs').then(fs => {",
      'process.env.CODEPUSH_ACCESS_KEY = fs.readFileSync(' +
        JSON.stringify(keyFile) +
        ",'utf8').trim();",
      'return import(' + JSON.stringify(pathToFileURL(cli).href) + '); });',
      '',
    ].join('\n'),
    { flag: 'wx', mode: 0o700 },
  );
  return launcher;
}

const dir = mkdtempSync(join(realpathSync(tmpdir()), 'kivri-project-'));
const home = join(dir, 'home');
let sandbox;
let devices;
let input;
try {
  mkdirSync(home, { mode: 0o700 });
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    USERPROFILE: home,
    CI: '1',
    npm_config_cache: process.env.npm_config_cache || join(homedir(), '.npm'),
  };
  const project = prepare(dir, platforms, env, { example: true });
  if (recovery) {
    // Only the disposable drill joins the first cohort. Use the real offer rule,
    // a fresh installation per platform and the same IDs in both bundles.
    const { bucket } = await import('../../../server/dist/device/rules.js');
    function earlyTester() {
      let id;
      do id = randomUUID();
      while (bucket(id, 'v1') >= 5 || bucket(id, 'v2') >= 5);
      return id;
    }
    const config = join(project.app, 'src/appConfig.ts');
    const before = readFileSync(config, 'utf8');
    const after = before.replace(
      'return installationId;',
      `return platform === 'ios' ? '${earlyTester()}' : '${earlyTester()}';`,
    );
    if (before === after) throw Error('Unexpected installation fixture');
    writeFileSync(config, after);
  }
  sandbox = await createSandbox({
    consoleUI: true,
    empty: true,
    timer: true,
    recovery,
    afterReady,
  });
  const { server, admin, put, db } = sandbox;
  process.env.PUBLIC_BASE_URL = server;
  const keyFile = put('admin.key', admin);
  isolate(project, home, server, keyFile);
  console.log('Console', server);
  console.log('Sign-in key file', keyFile);
  console.log('Release project', project.app);
  console.log(
    'Create Timer with ' + platforms.join(' and ') + '. The temporary CLI is signed in.',
  );
  devices = timerDevices(dir, project.app, platforms, server);
  console.log('Run Plan and Connect the SDK in the Release project. Then type build here.');
  console.log('Use one clean, running simulator or emulator per platform, or build manually.');
  console.log('After you see 25:00, type update here. Then submit from the project overview.');
  console.log('Use stats to see confirmed launches, or quit to erase the demo.');
  const session = join(project.app, 'src/session.json');
  const original = readFileSync(session, 'utf8');
  const appFile = join(project.app, 'App.tsx');
  const healthy = readFileSync(appFile, 'utf8');
  const broken = readFileSync(new URL('./Unconfirmed.tsx', import.meta.url), 'utf8');
  function prepareLateFailure() {
    const injected = healthy
      .replace(
        "import { Timer } from './src/Timer';",
        "import { LateFailure } from './LateFailure';",
      )
      .replace(
        '<Timer text={text} />',
        '<LateFailure client={client} text={text} language={language} />',
      );
    if (!injected.includes('<LateFailure ') || !injected.includes("from './LateFailure'"))
      throw Error('Unexpected timer fixture');
    const boundary = readFileSync(new URL('./LateFailure.tsx', import.meta.url), 'utf8');
    writeFileSync(join(project.app, 'LateFailure.tsx'), boundary, { flag: 'wx' });
    writeFileSync(session, second);
    writeFileSync(appFile, injected);
    console.log(
      'v2 prepared. Start both plans at 5%. Type open, check 45:00 and wait 15 seconds for a failure after ready(). Type stats, then open to check that v2 remains installed. Sign a rollback to v1 in each Staging environment, then open to check 15:00 under v3.',
    );
  }
  if (recovery)
    console.log(
      'Recovery drill. Temporary test IDs are in the first 5% for v1 and v2. Use New bundle to submit paused releases.',
    );
  const first = JSON.stringify({ edition: 1, minutes: 15 }, null, 2) + '\n';
  const second = JSON.stringify({ edition: 2, minutes: 45 }, null, 2) + '\n';
  async function stats() {
    const rows = await db.deployment.findMany({
      where: { name: 'Staging' },
      select: {
        app: { select: { name: true } },
        releases: {
          orderBy: { releasedAt: 'desc' },
          select: {
            label: true,
            rollout: true,
            originalLabel: true,
            stoppedAt: true,
            isDisabled: true,
          },
        },
        events: {
          where: { type: { in: ['ready', 'crash', 'runtimeFailure'] } },
          select: { subject: true, type: true },
        },
      },
    });
    return rows.map(({ app, releases, events }) => ({
      app: app.name,
      releases: releases.length,
      confirmed: events.filter((e) => e.type === 'ready').length,
      ...(afterReady && {
        v1Complete: releases.some(
          (r) => r.label === 'v1' && (r.rollout ?? 100) === 100 && !r.isDisabled,
        ),
      }),
      versions: releases.map(
        (r) =>
          r.label +
          (r.originalLabel ? ' ← ' + r.originalLabel : '') +
          ' · ' +
          (r.rollout ?? 100) +
          '% · ready ' +
          events.filter((e) => e.type === 'ready' && e.subject === r.label).length +
          ' · failed trial ' +
          events.filter((e) => e.type === 'crash' && e.subject === r.label).length +
          (afterReady
            ? ' · after ready ' +
              events.filter((e) => e.type === 'runtimeFailure' && e.subject === r.label).length
            : '') +
          (r.stoppedAt ? ' · stopped' : r.isDisabled ? ' · paused' : ''),
      ),
    }));
  }
  input = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: process.stdin.isTTY,
  });
  const close = () => input.close();
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
  input.once('SIGINT', close);
  for await (const line of input) {
    const cmd = line.trim();
    if (cmd === 'quit') break;
    if (cmd === 'build' || cmd === 'open') {
      try {
        if (cmd === 'build') {
          if (readFileSync(session, 'utf8') !== original)
            throw Error(
              'The timer has changed. Reopen the original build or start a fresh demo.',
            );
          await devices.build();
          console.log('Look for 25:00. Type update here when the SDK checks appear in Console.');
        } else {
          await devices.open();
          console.log(
            'Check the label and timer. Type stats for confirmations. After a slow download, type open again.',
          );
        }
      } catch (error) {
        console.error(error.message);
      }
    } else if (cmd === 'update') {
      if (readFileSync(session, 'utf8') !== original)
        console.log('Session already changed. No edits made.');
      else {
        writeFileSync(session, first);
        console.log(
          recovery
            ? '15:00 prepared. Submit paused via New bundle. Start automatic rollout on each Staging release, type open and wait for v1 to advance. Type broken to prepare v2.'
            : '15:00 prepared. Confirm each Staging command from Console, then type open here. After v1, type second to try a rollout.',
        );
      }
    } else if (cmd === (recovery ? 'broken' : 'second')) {
      if (readFileSync(appFile, 'utf8') !== healthy) {
        console.log('App.tsx changed. No edits made.');
        continue;
      }
      const current = readFileSync(session, 'utf8');
      if (current !== first) {
        console.log(
          current === second
            ? '45:00 already prepared.'
            : 'Expected the original 15:00 update. No edits made.',
        );
        continue;
      }
      const profiles = JSON.parse(readFileSync(join(project.app, 'nowpush.config.json'), 'utf8'));
      const rows = await stats();
      if (
        !platforms.every((p) =>
          rows.some((r) => r.app === profiles[p]?.app && r.releases === 1 && r.confirmed > 0),
        )
      ) {
        console.log('Wait for a confirmed v1 on each platform. Check stats.');
        continue;
      }
      if (readFileSync(session, 'utf8') !== first || readFileSync(appFile, 'utf8') !== healthy) {
        console.log('Sources changed. No edits made.');
        continue;
      }
      if (afterReady) {
        if (rows.some((r) => !r.v1Complete))
          console.log('Wait until v1 reaches 100% on each platform. Check stats.');
        else prepareLateFailure();
        continue;
      }
      if (cmd === 'broken') {
        writeFileSync(appFile, broken);
        console.log(
          'Unconfirmed v2 prepared. Submit paused to Staging, then start automatic rollout on each platform. Type open to see the failed screen. Type open again for native recovery, then stats.',
        );
        continue;
      }
      writeFileSync(session, second);
      console.log(
        '45:00 prepared. Choose New bundle in Console. Start with a small share in Staging for each platform. Use open and stats after each change. A device outside the rollout stays on v1.',
      );
      console.log(
        'After 100%, check v2 on both devices. Roll back to v1 in Releases and expect 15:00 under a new label.',
      );
    } else if (cmd === 'stats') {
      console.log(await stats());
    } else
      console.log(
        'build | update | ' + (recovery ? 'broken' : 'second') + ' | open | stats | quit',
      );
  }
} finally {
  input?.close();
  try {
    await devices?.close();
    await sandbox?.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
