import assert from 'node:assert/strict';
import { checkGradle } from '../../../scripts/gradle-check.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (file) => readFileSync(file, 'utf8');
const readJSON = (file) => JSON.parse(read(file));
const save = (file, body) =>
  writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body, null, 2) + '\n');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

export function template(dir, example) {
  // Only copy the checked-in React Native template. A user's build outputs,
  // local credentials, IDE settings and deployment profiles stay outside it.
  const ignored = new Set([
    'Pods',
    'build',
    'node_modules',
    '.gradle',
    '.cxx',
    '.idea',
    'userdata',
    'xcuserdata',
    '.xcode.env',
    '.DS_Store',
    'local.properties',
    'Podfile.lock',
    'DerivedData',
  ]);
  const include = (source) =>
    !ignored.has(basename(source)) &&
    !/\.(?:local|key|pem|jks|keystore|xcworkspace)$/.test(source) &&
    !basename(source).startsWith('.env') &&
    !lstatSync(source).isSymbolicLink();
  for (const name of [
    'ios',
    'android',
    'app.json',
    'index.js',
    'babel.config.js',
    'metro.config.js',
    'tsconfig.json',
    'package.json',
    'package-lock.json',
    ...(example
      ? ['App.tsx', 'src/Timer.tsx', 'src/strings.ts', 'src/session.json', 'src/appConfig.ts']
      : []),
  ])
    cpSync(join(root, 'example', name), join(dir, name), { recursive: true, filter: include });
  if (!example) copyFileSync(new URL('./App.tsx', import.meta.url), join(dir, 'App.tsx'));

  const pkg = readJSON(join(dir, 'package.json'));
  // The temporary app consumes the packed SDK, outside the source checkout.
  delete pkg.dependencies['@kivri/react-native-sdk'];
  pkg.scripts = {
    'ios:release': pkg.scripts['ios:release'],
    'android:release': pkg.scripts['android:release'],
    tsc: 'tsc --noEmit',
  };
  save(join(dir, 'package.json'), pkg);

  function replace(name, pattern, value) {
    const file = join(dir, name);
    const before = read(file);
    const after = before.replace(pattern, value);
    assert.notEqual(after, before, 'Unexpected RN template in ' + name);
    save(file, after);
  }

  const identifier = example ? 'dev.nowpush.timerfixture' : 'dev.nowpush.modulefixture';
  replace(
    'ios/CodePushExample.xcodeproj/project.pbxproj',
    /PRODUCT_BUNDLE_IDENTIFIER = "[^"]+";/g,
    'PRODUCT_BUNDLE_IDENTIFIER = "' + identifier + '";',
  );
  replace(
    'android/app/build.gradle',
    'applicationId "dev.nowpush.sample"',
    'applicationId "' + identifier + '"',
  );
  if (!example)
    save(
      join(dir, 'android/app/src/main/res/values/strings.xml'),
      '<resources><string name="app_name">NOW Learning</string></resources>\n',
    );
}

function install(pkg, dir, env, prebuilt) {
  const vendor = join(dir, 'vendor');
  mkdirSync(vendor);
  const filename =
    prebuilt?.filename ??
    execFileSync(npm, ['pack', '--silent', '--ignore-scripts', '--pack-destination', vendor], {
      cwd: join(root, pkg),
      env,
      encoding: 'utf8',
    }).trim();
  assert.match(filename, /^(?:kivri-cli|kivri-react-native-sdk)-[\w.-]+\.tgz$/);
  if (prebuilt) writeFileSync(join(vendor, filename), prebuilt.bytes, { flag: 'wx' });
  const archive = 'vendor/' + filename;
  const options = { cwd: dir, env, stdio: 'inherit' };
  const flags = ['--no-audit', '--no-fund', '--ignore-scripts', '--offline'];
  execFileSync(
    npm,
    ['install', '--package-lock-only', '--save-exact', './' + archive, ...flags],
    options,
  );

  // The local package can only introduce dependencies from an audited lock.
  const allowed = new Set();
  for (const name of ['', 'sdk', 'example']) {
    const lock = readJSON(join(root, name, 'package-lock.json'));
    for (const entry of Object.values(lock.packages))
      if (entry.integrity) allowed.add(entry.integrity);
  }
  const tarball =
    'sha512-' +
    createHash('sha512')
      .update(readFileSync(join(dir, archive)))
      .digest('base64');
  const lock = readJSON(join(dir, 'package-lock.json'));
  for (const [name, entry] of Object.entries(lock.packages)) {
    if (!name) continue;
    if (entry.resolved === 'file:' + archive) assert.equal(entry.integrity, tarball);
    else assert(allowed.has(entry.integrity), 'Unreviewed dependency in the fixture: ' + name);
  }
  execFileSync(npm, ['ci', ...flags], options);
}

export function prepare(dir, platforms, env, { example = false, archives } = {}) {
  const app = join(dir, 'app');
  const tool = join(dir, 'tool');
  mkdirSync(tool);
  mkdirSync(app);
  template(app, example);
  save(join(tool, 'package.json'), { name: 'now-fixture', version: '1.0.0', private: true });
  install('cli', tool, env, archives?.cli);
  install('sdk', app, env, archives?.sdk);

  if (platforms.includes('android')) checkGradle(join(app, 'android'));
  if (platforms.includes('android') && !existsSync(join(app, 'android/app/debug.keystore'))) {
    execFileSync(
      'keytool',
      [
        '-genkeypair',
        '-keystore',
        'debug.keystore',
        '-alias',
        'androiddebugkey',
        '-storepass',
        'android',
        '-keypass',
        'android',
        '-dname',
        'CN=Android Debug,O=Android,C=US',
        '-keyalg',
        'RSA',
        '-keysize',
        '2048',
        '-validity',
        '30',
      ],
      { cwd: join(app, 'android/app'), env },
    );
  }
  return { app, cli: join(tool, 'node_modules/@kivri/cli/bin/kivri.mjs') };
}

export function bundle(dir, app, platform, env) {
  const host = join(dir, platform);
  mkdirSync(host);
  const entry = platform === 'ios' ? 'main.jsbundle' : 'index.android.bundle';
  const rn = join(app, 'node_modules/react-native/cli.js');
  execFileSync(
    process.execPath,
    [
      rn,
      'bundle',
      '--platform',
      platform,
      '--dev',
      'false',
      '--entry-file',
      'index.js',
      '--minify',
      'true',
      '--max-workers',
      '3',
      '--bundle-output',
      join(host, entry),
      '--assets-dest',
      host,
    ],
    { cwd: app, env, stdio: 'inherit' },
  );
}
