import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { check, containsSecret } from '../checks.mjs';
import { xcodeCapture } from '../xcode.mjs';
import { findHosts, nativeVersions, patchHost } from '../init.mjs';
import { platforms, releaseProfiles } from '../profiles.mjs';
import { inside, read, stat, validPort } from './state.mjs';

const sdkName = '@kivri/react-native-sdk';
const profileFile = 'nowpush.config.json';
const androidDir = 'android/app/src/main';
const sdkVersion = JSON.parse(read(new URL('../../package.json', import.meta.url))).version;
export const archive = 'vendor/kivri-react-native-sdk-' + sdkVersion + '.tgz';

// npm and native hosts must never write through a link outside the checkout.
export function appFile(root, name, optional = false) {
  const path = join(root, name);
  let parent = root;
  for (const part of name.split('/')) {
    check(part && part !== '.' && part !== '..', 'Invalid project path.');
    parent = join(parent, part);
    const info = stat(parent);
    check(
      !info || (parent === path ? info.isFile() && info.nlink === 1 : info.isDirectory()),
      'Use regular files and directories inside the React Native project. Check ' + name + '.',
    );
  }
  if (optional && !stat(path)) return;
  check(stat(path), 'Missing ' + name + ' in the React Native app.');
  return read(path);
}

function appName(root, pkg, explicit) {
  const app = JSON.parse(appFile(root, 'app.json', true) ?? '{}');
  const name = (explicit ?? app.name ?? pkg.name?.split('/').at(-1))?.normalize('NFC');
  check(
    typeof name === 'string' &&
      /^[a-zA-Z0-9][\w .-]{0,79}$/.test(name) &&
      name === name.trim() &&
      !containsSecret(name),
    'Supply a project name with --name Wallet. Use letters, numbers, spaces, periods, hyphens or underscores.',
  );
  return name;
}

function mobile(root, platform, name, version, previous, prepared) {
  const ios = platform === 'ios';
  const base = join(root, ios ? 'ios' : androidDir);
  check(
    stat(base)?.isDirectory() && inside(root, realpathSync(base)),
    'Missing native ' + platform + ' directory.',
  );
  const hosts = findHosts(base, ios);
  check(
    hosts.length === 1,
    'Expected one Swift bundleURL or Kotlin MainApplication host for ' + platform + '.',
  );
  const host = relative(root, hosts[0]).replaceAll('\\', '/');
  const code = appFile(root, host);
  check(
    previous || !/nowPushRuntime:\s*String\?\s*=\s*"/.test(code),
    'A native loader is already active. Check the existing profile before connecting a local server.',
  );
  const patched = patchHost(code, ios, previous?.runtime ?? 'local-check', prepared);
  if (previous)
    check(patched === code, 'The native loader changed. Check your local profile and runtime.');
  const found = nativeVersions(root, ios);
  version ??= previous?.version ?? (found.size === 1 ? [...found][0] : undefined);
  check(
    typeof version === 'string' &&
      /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(version),
    'Cannot determine the ' +
      platform +
      ' binary version. Supply -t 1.0.0 or choose one platform with -p.',
  );
  check(
    (found.size !== 1 || found.has(version)) && (!previous || version === previous.version),
    'The ' +
      platform +
      ' binary version changed. Check the build settings and use a new runtime.',
  );
  return { platform, version, app: name + (ios ? '-iOS' : '-Android'), host };
}

const registration =
  /^([ \t]*)AppRegistry\.registerComponent\(\s*([\w$]+|['"][\w.-]+['"])\s*,\s*\(\s*\)\s*=>\s*([\w$]+)\s*,?\s*\)[ \t]*;?[ \t]*$/gm;

function entryPoint(root, old, existing) {
  const entry = appFile(root, 'index.js');
  const managed =
    entry.includes("from '@kivri/react-native-sdk/react'") && entry.includes('withNowPush(');
  if (old && managed && entry.includes("from './nowpush.config.json'")) return;
  const message =
    'Unsupported entry point. Use a single AppRegistry.registerComponent(name, () => App) in index.js or follow the manual SDK guide.';
  const matches = [...entry.matchAll(registration)];
  check(
    matches.length === 1 &&
      entry.match(/registerComponent\s*\(/g)?.length === 1 &&
      !/withNowPush|nowPushProfiles|NowPushNative|NowPushRoot|codePush|nowpush\.config|@now-codepush|react-native-rovi|@kivri\/react-native-sdk/i.test(
        entry,
      ),
    message,
  );
  const [line, indent, id, component] = matches[0];
  const imported = entry.match(/^\s*import\s+([\w$]+)\s+from\s+['"]\.\/([\w.-]+)['"]/m);
  check(imported && imported[1] === component && !imported[2].startsWith('.'), message);
  const sources = [
    imported[2],
    ...['tsx', 'js', 'jsx', 'ts'].map((ext) => imported[2] + '.' + ext),
  ].filter((name) => stat(join(root, name))?.isFile());
  check(sources.length === 1, message);
  const app = appFile(root, sources[0]);
  if (existing && /\buseOTA\(/.test(app) && /@kivri\/react-native-sdk\/react/.test(app)) {
    check(
      /\buseLaunch\(/.test(app) &&
        /startClient\(/.test(app) &&
        /createNativeClient\(/.test(appFile(root, 'src/appConfig.ts', true) ?? ''),
      message,
    );
    return;
  }
  check(
    !old &&
      !/codePush|nowpush\.config|@now-codepush|react-native-rovi|@kivri\/react-native-sdk/i.test(
        app,
      ),
    message,
  );
  const ending = entry.includes('\r\n') ? '\r\n' : '\n';
  const insert = [
    "import * as NowPushNative from 'react-native';",
    "import { withNowPush } from '@kivri/react-native-sdk/react';",
    "import nowPushProfiles from './nowpush.config.json';",
    '',
    'const NowPushRoot = withNowPush(' +
      component +
      ', nowPushProfiles, NowPushNative, __DEV__);',
    indent + 'AppRegistry.registerComponent(' + id + ', () => NowPushRoot);',
  ].join(ending);
  return entry.replace(line, () => insert);
}

const networkXml = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="false" />
    <domain-config cleartextTrafficPermitted="true">
        <domain includeSubdomains="false">127.0.0.1</domain>
    </domain-config>
</network-security-config>
`;

function androidNetwork(root, edits) {
  const file = androidDir + '/AndroidManifest.xml';
  const manifest = appFile(root, file);
  const message =
    'Check the Android network policy. Permit HTTP only for 127.0.0.1 or use the manual HTTPS setup.';
  check(
    manifest.includes('android.permission.INTERNET') &&
      manifest.match(/<application\b/g)?.length === 1,
    message,
  );
  const config = manifest.match(/android:networkSecurityConfig\s*=\s*["']@xml\/([\w]+)["']/);
  if (config) {
    const xml = appFile(root, androidDir + '/res/xml/' + config[1] + '.xml').replace(
      /<!--[\s\S]*?-->/g,
      '',
    );
    check(
      [
        ...xml.matchAll(
          /<domain-config\b[^>]*cleartextTrafficPermitted="true"[^>]*>([\s\S]*?)<\/domain-config>/g,
        ),
      ].some((m) => /<domain\b[^>]*>\s*127\.0\.0\.1\s*<\/domain>/.test(m[1])),
      message,
    );
    return;
  }
  const xml = androidDir + '/res/xml/nowpush_local.xml';
  check(
    !manifest.includes('networkSecurityConfig') && appFile(root, xml, true) === undefined,
    message,
  );
  edits[file] = manifest.replace(
    '<application',
    '<application android:networkSecurityConfig="@xml/nowpush_local"',
  );
  edits[xml] = networkXml;
}

function port(value, previous) {
  if (value === undefined) return previous;
  const n = Number(value);
  check(
    validPort(n) && String(n) === value && (!previous || previous === n),
    'Choose a TCP port from 1024 to 65535. Keep existing ports on restart.',
  );
  return n;
}

export function planApp({ root, dir, adminDir, saved }, flags) {
  const pkg = JSON.parse(appFile(root, 'package.json'));
  const name = appName(root, pkg, flags.name ?? saved?.name);
  check(!saved || name === saved.name, 'Use the original project name for this app.');
  const config = releaseProfiles(root) ?? {};
  const connected = saved?.connected;
  check(
    connected || !Object.keys(config).length,
    'An OTA profile already exists. Keep its server and keys or use a clean app copy.',
  );
  check(!flags.platform || platforms.includes(flags.platform), 'Choose -p ios or -p android.');
  const selected =
    saved?.platforms.map((target) => target.platform) ??
    platforms.filter((p) =>
      flags.platform
        ? p === flags.platform
        : existsSync(join(root, p === 'ios' ? 'ios' : androidDir)),
    );
  check(
    selected.length && (!flags.platform || selected.includes(flags.platform)),
    'Check the native platforms or choose -p ios or -p android.',
  );
  check(
    !inside(dir, adminDir) || adminDir === join(dir, 'admin'),
    'Choose a separate admin directory.',
  );
  if (!saved && stat(adminDir))
    check(
      stat(adminDir).isDirectory() && !readdirSync(adminDir).length,
      'Choose a new or empty admin directory. Existing files are left untouched.',
    );
  const adminPort = port(flags.port, saved?.adminPort);
  const devicePort = port(flags['device-port'], saved?.devicePort);
  check(!adminPort || adminPort !== devicePort, 'Use different ports for admin and devices.');
  const plan = planMobile({ root, selected, name, saved, loopback: true }, flags);
  return { name, adminPort, devicePort, ...plan };
}

export function planMobile(
  { root, selected, name, saved, loopback, existingEntry = saved?.connected },
  flags,
) {
  const pkg = JSON.parse(appFile(root, 'package.json'));
  check(pkg?.dependencies?.['react-native'], 'Run this command inside a React Native app.');
  const connected = saved?.connected;
  const targets = selected.map((p) =>
    mobile(
      root,
      p,
      name,
      flags['target-binary-version'],
      connected && saved.platforms.find((t) => t.platform === p),
      flags.delivery !== undefined,
    ),
  );
  const edits = {};
  if (loopback && selected.includes('android')) androidNetwork(root, edits);
  check(
    !pkg.dependencies['@now-codepush/sdk'] && !pkg.dependencies['react-native-rovi'],
    'Replace the old SDK with @kivri/react-native-sdk before running init.',
  );
  const exists = !!pkg.dependencies[sdkName];
  const entry = entryPoint(root, existingEntry, exists);
  if (entry) edits['index.js'] = entry;
  if (exists) {
    const installed = join(root, 'node_modules', sdkName, 'package.json');
    const sdk = existsSync(installed) && JSON.parse(read(installed));
    check(
      sdk?.name === sdkName &&
        sdk.nowPush?.deviceApi &&
        (sdk.nowPush.localInit || (!entry && !connected)),
      'Check the existing SDK. Install the matching version with local init support or use the manual SDK guide.',
    );
  } else {
    check(
      !connected &&
        !pkg.workspaces &&
        (!pkg.packageManager || pkg.packageManager.startsWith('npm@')) &&
        !['yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'npm-shrinkwrap.json'].some(
          (file) => existsSync(join(root, file)),
        ),
      'Automatic SDK installation requires an npm app. For another package manager, install the matching SDK first.',
    );
    check(
      appFile(root, archive, true) === undefined,
      'The SDK archive already exists. Check vendor/ before continuing.',
    );
    appFile(root, 'package-lock.json', true);
  }
  const xcode = selected.includes('ios') && xcodeCapture(root, true);
  const changes = [
    ...(xcode ? [relative(root, xcode.file).replaceAll('\\', '/')] : []),
    ...(!exists ? ['package.json', 'package-lock.json', archive] : []),
    ...Object.keys(edits),
    ...targets.map((t) => t.host),
    profileFile,
  ];
  return { platforms: targets, install: !exists, edits, changes: connected ? [] : changes };
}
