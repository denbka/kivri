// Build only isolated copies. A probe cannot be enabled in the actual example.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { createSandbox } from '../../../src/sandbox.mjs';
import { connectTimer } from './example.mjs';
import { deviceUpgrade } from './startup-upgrade.mjs';
import { prepare } from './prepare.mjs';

const read = (file) => readFileSync(file, 'utf8');
const { version } = JSON.parse(read('package.json'));
const archive = (pkg, previous = false) => {
  const filename = 'kivri-' + pkg + '-' + (previous ? '0.3.0' : version) + '.tgz';
  const file = previous ? process.env.KIVRI_PREVIOUS_SDK : 'artifacts/' + filename;
  assert(file, 'Set KIVRI_PREVIOUS_SDK to the official 0.3.0 SDK tarball');
  const bytes = readFileSync(file);
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (previous)
    assert.equal(digest, '34995b100a4d6e6a6b0b4f634ad69f5a5784d5893660c013560c0a0308da4a98');
  else
    assert(
      read('artifacts/SHA256SUMS')
        .split('\n')
        .includes(digest + '  ' + filename),
    );
  return { filename, bytes };
};

function probes(app, channel) {
  const id = 'dev.kivri.startup.' + channel;
  function change(source, before, after) {
    assert.equal(source.split(before).length, 2, 'Expected one native measurement point');
    return source.replace(before, after);
  }
  function edit(name, transform) {
    const file = join(app, name);
    const before = read(file);
    const after = transform(before);
    assert.notEqual(after, before, 'Missing measurement point in ' + name);
    writeFileSync(file, after);
  }
  for (const name of [
    'ios/CodePushExample.xcodeproj/project.pbxproj',
    'android/app/build.gradle',
  ])
    edit(name, (s) => s.replaceAll('dev.nowpush.timerfixture', id));
  edit('src/appConfig.ts', (s) =>
    s.replace(
      '  startup ??=',
      "  if (installationId === 'kivri-disabled') return Promise.resolve(null);\n  startup ??=",
    ),
  );
  edit('App.tsx', (s) =>
    s.replace(
      'testID="timer"',
      `testID={client === null ? 'timer-disabled' : updates.status === 'current' ? 'timer-current' : 'timer-waiting'}`,
    ),
  );

  const android = 'android/app/src/main/java/com/codepushexample/';
  edit(android + 'MainApplication.kt', (s) =>
    s.replace(
      'if (BuildConfig.DEBUG) null else',
      'if (BuildConfig.DEBUG || skipKivri) null else',
    ),
  );
  edit(android + 'MainActivity.kt', (s) => {
    s = change(
      s,
      '  override fun getMainComponentName',
      `  override fun onCreate(savedInstanceState: Bundle?) {
    skipKivri = intent.getBooleanExtra("kivri-disabled", false)
    super.onCreate(savedInstanceState)
    intent.getStringExtra("kivri-measure")?.let { observeTimer(it) }
  }

  override fun getMainComponentName`,
    );
    return (
      change(
        s,
        'putString("installationId", id)\n',
        'putString("installationId", if (skipKivri) "kivri-disabled" else id)\n',
      ) +
      '\n' +
      read(new URL('./startup-android.kt', import.meta.url))
    );
  });
  edit('ios/CodePushExample/AppDelegate.swift', (s) => {
    s = change(
      s,
      '    let delegate = ReactNativeDelegate()',
      '    let probe = StartupProbe()\n    let delegate = ReactNativeDelegate()',
    );
    s = change(s, '    return true', '    probe.observe(window)\n    return true');
    s = change(
      s,
      '    return ["installationId": id]',
      '    return ["installationId": CommandLine.arguments.contains("kivri-disabled") ? "kivri-disabled" : id]',
    );
    return (
      change(
        s,
        '    nowPushRuntime.flatMap',
        '    (CommandLine.arguments.contains("kivri-disabled") ? nil : nowPushRuntime).flatMap',
      ) +
      '\n' +
      read(new URL('./startup-ios.swift', import.meta.url))
    );
  });
}

const upgrade = process.argv[2] === '--upgrade';
assert.equal(process.argv.length, upgrade ? 3 : 2, 'Use startup.mjs [--upgrade]');
const cli = archive('cli');
const sdk = { previous: archive('react-native-sdk', true), current: archive('react-native-sdk') };
const dir = mkdtempSync(join(realpathSync(tmpdir()), 'kivri-startup-'));
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  CI: '1',
  npm_config_cache: process.env.npm_config_cache || join(process.env.HOME, '.npm'),
};
const targets = ['ios', 'android'];
let sandbox;
try {
  const projects = {};
  for (const [channel, tarball] of Object.entries(sdk)) {
    const base = join(dir, channel);
    mkdirSync(base);
    projects[channel] = prepare(base, targets, env, {
      example: true,
      archives: { cli, sdk: tarball },
    });
  }
  sandbox = await createSandbox({ empty: true });
  const command = upgrade ? await deviceUpgrade(sandbox, projects, targets) : null;
  if (!upgrade)
    for (const [channel, project] of Object.entries(projects)) {
      for (const platform of targets)
        await connectTimer(sandbox, project, platform, 'Launch-' + channel);
      probes(project.app, channel);
    }
  console.log('Isolated timer builds', dir);
  console.log('Android reverse port', new URL(sandbox.server).port);
  console.log(
    'Keep this server running. Type quit after measuring and uninstalling both fixtures.',
  );
  const input = createInterface({ input: process.stdin, terminal: false });
  try {
    if (command) console.log(await command('help'));
    for await (const line of input) {
      if (line.trim() === 'quit') break;
      if (command) {
        try {
          console.log(JSON.stringify(await command(line.trim())));
        } catch (error) {
          console.warn(
            error instanceof assert.AssertionError
              ? error.message
              : 'Upgrade action failed. Check the fixture and try stats.',
          );
        }
      }
    }
  } finally {
    input.close();
    process.stdin.pause();
  }
} finally {
  try {
    await sandbox?.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
