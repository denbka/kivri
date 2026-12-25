import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import semver from 'semver';

export class FingerprintError extends Error {}

const validDigest = /^[a-f0-9]{64}$/;
const format = 'now-native-v1';
const digest = (value) => createHash('sha256').update(value).digest('hex');
const ignored =
  /^(?:\.|Pods$|DerivedData$|xcuserdata$|build$|dist$|generated$|node_modules$|coverage$|test$|tests$|androidTest$|__tests__$|example$|examples$)/i;
const protectedName =
  /(?:^|[-_.])(?:credentials?|secrets?|private|keystore|password|local|signing|google-services|GoogleService-Info)(?:$|[-_.])/i;
const common = /(?:\.(?:c|cc|cpp|cxx|h|hh|hpp|cmake)|^CMakeLists\.txt)$/i;
const iosSource =
  /(?:\.(?:m|mm|swift|podspec(?:\.json)?|pbxproj|xcconfig|entitlements|modulemap|xcprivacy|storyboard|xib)|^(?:Podfile(?:\.lock)?|Package\.resolved|Info\.plist))$/i;
const androidSource =
  /(?:\.(?:java|kt|kts|aidl|gradle|pro|xml)|^(?:gradle\.lockfile|libs\.versions\.toml|gradle-wrapper\.properties))$/i;
const binary = { ios: /\.a$/i, android: /\.(?:aar|jar|so)$/i };
const packageName = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i;
const defaultNative =
  /^(?:@now-codepush\/sdk|react-native-rovi|@kivri\/react-native-sdk|react-native|expo|expo-modules-core)$/;
const change =
  'Native inputs changed. Choose a new --runtime, rebuild the native binary and record its fingerprint.';
const stat = (file) => lstatSync(file, { throwIfNoEntry: false });

function requireCheck(ok, message) {
  if (!ok) throw new FingerprintError(message);
}

function json(file, optional = false) {
  const info = stat(file);
  if (!info && optional) return {};
  requireCheck(
    info?.isFile(),
    'Expected a regular project manifest. Check package.json and nowpush.config.json.',
  );
  const result = JSON.parse(readFileSync(file, 'utf8'));
  requireCheck(
    result && typeof result === 'object' && !Array.isArray(result),
    'Invalid project manifest.',
  );
  return result;
}

export function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, stable(value[key])]),
    );
  return value;
}

function nativeFile(name, platform) {
  return (
    !protectedName.test(name) &&
    (common.test(name) ||
      binary[platform].test(name) ||
      (platform === 'ios' ? iosSource : androidSource).test(name))
  );
}

function codegenFile(name, platform) {
  // Codegen accepts platform-specific specs as well as common specs. App JS
  // outside the established native module/component names stays OTA-eligible.
  const [base, ...parts] = name.replace(/\.fb(?=\.)/, '').split('.');
  const extension = parts.pop();
  if (!['ts', 'tsx', 'js', 'jsx'].includes(extension)) return false;
  if (parts.length && (parts.length !== 1 || parts[0] !== platform)) return false;
  return /^(Native.+|.+NativeComponent)/.test(base);
}

function codegenRoots(packageRoot, config) {
  if (!config) return [];
  const sources = [config, ...(config.libraries ?? [])]
    .map((library) => library.jsSrcsDir)
    .filter((src) => src !== undefined);
  const roots = new Set();

  for (const src of sources) {
    requireCheck(typeof src === 'string', 'Expected a codegen source directory.');
    const path = resolve(packageRoot, src);
    requireCheck(
      path === packageRoot || path.startsWith(packageRoot + sep),
      'Codegen inputs must stay inside the declaring package.',
    );

    // Check each component before opening its child. A symlink in the middle
    // of a path must not lead the scan outside the package.
    let folder = packageRoot;
    for (const part of relative(packageRoot, path).split(sep)) {
      folder = join(folder, part);
      const info = stat(folder);
      if (!info) break;
      requireCheck(info.isDirectory(), 'Linked codegen inputs cannot be verified.');
    }
    roots.add(path);
  }

  return roots;
}

export function androidSettings(file) {
  const info = stat(file);
  if (!info) return;
  requireCheck(info.isFile(), 'Expected a regular Android gradle.properties file.');

  // This file may also contain signing credentials. Never include a digest
  // of the file itself, arbitrary key/value pairs or rejected values.
  const fields = {};
  for (const line of readFileSync(file, 'utf8').split(/\r\n?|\n/)) {
    const match = /^\s*(newArchEnabled|hermesEnabled|reactNativeArchitectures)(?=\s|[:=]|$)/.exec(
      line,
    );
    if (!match) continue;

    const name = match[1];
    const raw = line.slice(match[0].length).trim().replace(/^[:=]/, '');
    const value = raw
      .split(',')
      .map((part) => part.trim())
      .join(',');
    const valid =
      name === 'reactNativeArchitectures'
        ? /^[a-zA-Z0-9_-]+(?:,[a-zA-Z0-9_-]+)*$/.test(value)
        : /^(true|false)$/i.test(value);
    requireCheck(valid, 'Check the React Native build options in Android gradle.properties.');
    fields[name] = value;
  }
  if (Object.keys(fields).length) return stable(fields);
}

// Hash allowlisted build inputs only. No shell, build scripts, dependency imports,
// signing stores, dotenv files, absolute paths or filesystem timestamps.
function compute(root, platform, edit, evidence = false) {
  requireCheck(['ios', 'android'].includes(platform), 'Choose -p ios or -p android.');
  const base = join(root, platform);
  requireCheck(
    stat(base)?.isDirectory(),
    'A native project is required. Set --project-dir to the checked-out app.',
  );
  const pkg = json(join(root, 'package.json'));
  const manifest = new Map();
  const extra = new Map();
  const runtimes = new Set();
  function supplement(file) {
    if (!evidence || !stat(file)) return;
    requireCheck(stat(file).isFile(), 'Use regular files for build and linking settings.');
    extra.set(
      'source/' + logical(file),
      digest(readFileSync(file, 'utf8').replace(/\r\n/g, '\n')),
    );
  }

  const logical = (file) => relative(root, file).split(sep).join('/');
  let files = 0,
    dependencies = 0;

  function add(file) {
    if (manifest.has('source/' + logical(file))) return;
    requireCheck(
      stat(file)?.isFile(),
      'Use regular files for native inputs. Linked sources cannot be verified.',
    );
    const planned = Array.isArray(edit) ? edit.find((change) => change.file === file) : edit;
    let content = planned?.file === file ? Buffer.from(planned.content) : readFileSync(file);
    if (!binary[platform].test(file)) {
      let text = content.toString('utf8').replace(/\r\n/g, '\n');
      // init writes the runtime into the host. A new runtime is an output,
      // never an input to its own compatibility digest.
      text = text.replace(
        /^(private (?:let|val) nowPushRuntime: String\? = )"([\w.-]+)"( \/\/ now-codepush)$/gm,
        (_, prefix, id, suffix) => {
          runtimes.add(id);
          return prefix + '"<runtime>"' + suffix;
        },
      );
      content = text;
    }
    manifest.set('source/' + logical(file), digest(content));
    files++;
  }

  function walk(dir, codegen = false) {
    const info = stat(dir);
    if (!info) {
      requireCheck(!evidence || !codegen, 'Install the complete codegen source directories.');
      return;
    }
    requireCheck(info.isDirectory(), 'Linked native source folders cannot be verified.');
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const name = entry.name;
      if (ignored.test(name) || protectedName.test(name)) continue;
      const path = join(dir, name);
      if (entry.isSymbolicLink() && !/\.(?:pem|p8|p12|key|keystore|mobileprovision)$/i.test(name))
        throw new FingerprintError('Linked native sources cannot be verified.');
      if (entry.isDirectory()) walk(path, codegen);
      else if (codegen ? codegenFile(name, platform) : nativeFile(name, platform)) add(path);
    }
  }

  walk(base);
  if (evidence) {
    for (const ext of ['cjs', 'mjs', 'ts']) supplement(join(root, 'react-native.config.' + ext));
    if (platform === 'ios')
      for (const entry of readdirSync(base, { withFileTypes: true }))
        if (entry.isDirectory() && entry.name.endsWith('.xcodeproj'))
          supplement(join(base, entry.name, '.spm-injected.json'));
  }
  if (platform === 'android') {
    const settings = androidSettings(join(base, 'gradle.properties'));
    if (settings) {
      manifest.set('android/gradle.properties', digest(JSON.stringify(settings)));
      files++;
    }
  }
  for (const name of ['cpp', 'native']) walk(join(root, name));
  const linking = join(root, 'react-native.config.js');
  if (stat(linking)) add(linking);
  if (pkg.codegenConfig) {
    manifest.set('codegen', digest(JSON.stringify(stable(pkg.codegenConfig))));
    for (const folder of codegenRoots(root, pkg.codegenConfig)) walk(folder, true);
  }

  const lock = json(join(root, 'package-lock.json'), true);
  const declared = { ...pkg.dependencies, ...pkg.optionalDependencies };
  if (evidence)
    requireCheck(
      pkg.dependencies?.['react-native'] && pkg.dependencies?.['@kivri/react-native-sdk'],
      'Declare React Native and the Kivri SDK in the application dependencies.',
    );
  const modules = join(root, 'node_modules');
  requireCheck(
    !stat(modules) || stat(modules).isDirectory(),
    'Use a local dependency installation to check native modules.',
  );
  for (const name of Object.keys(declared).sort()) {
    if (!packageName.test(name)) {
      requireCheck(!evidence, 'Check package names in the application manifest.');
      continue;
    }
    const module = join(modules, name);
    const scope = name.startsWith('@') && join(modules, name.split('/')[0]);
    if (scope && stat(scope)?.isSymbolicLink())
      throw new FingerprintError('Use a local dependency installation to check native modules.');
    const installed = stat(module);
    const inside = installed && realpathSync(module).startsWith(root + sep);
    requireCheck(
      !installed || inside,
      'Dependency outside the project. Verify it from a self-contained checkout.',
    );
    const dir = inside ? realpathSync(module) : null;
    const contents = dir && stat(dir)?.isDirectory() ? readdirSync(dir) : [];
    const pods = contents.filter((x) => /\.podspec(?:\.json)?$/.test(x));
    const nativeFolders =
      platform === 'ios'
        ? ['ios', 'apple', 'React', 'ReactCommon']
        : ['android', 'ReactAndroid', 'ReactCommon'];
    const folders = [...nativeFolders, 'cpp', 'common'].filter((x) => contents.includes(x));
    const conventional = /(^|\/)react-native-|^@react-native[-/]|^expo-/.test(name);
    const packageInfo = dir ? json(join(dir, 'package.json'), true) : {};
    if (evidence) {
      if (Object.hasOwn(pkg.dependencies ?? {}, name) || installed) {
        requireCheck(
          typeof packageInfo.version === 'string' && packageInfo.version.length,
          'Install the complete application dependency tree before checking a release.',
        );
      }
      if (name === 'react-native' || name === '@kivri/react-native-sdk') {
        const react = name === 'react-native';
        const folder = react ? (platform === 'ios' ? 'React' : 'ReactAndroid') : platform;
        const spec = declared[name];
        requireCheck(
          packageInfo.name === name &&
            semver.valid(packageInfo.version) &&
            (!semver.validRange(spec) || semver.satisfies(packageInfo.version, spec)) &&
            dir &&
            stat(join(dir, folder))?.isDirectory() &&
            (react || packageInfo.nowPush?.deviceApi === true),
          'Check the installed React Native and Kivri SDK packages.',
        );
      }
      if (dir) {
        for (const file of contents)
          if (nativeFile(file, platform) && stat(join(dir, file))?.isFile())
            supplement(join(dir, file));
        for (const ext of ['cjs', 'mjs', 'ts'])
          supplement(join(dir, 'react-native.config.' + ext));
        if (packageInfo.swiftpmConfig && platform === 'ios')
          extra.set(
            'package/' + name + '/swiftpm',
            digest(JSON.stringify(stable(packageInfo.swiftpmConfig))),
          );
      }
    }
    if (
      !defaultNative.test(name) &&
      !folders.some((x) => nativeFolders.includes(x)) &&
      !(platform === 'ios' && pods.length) &&
      !(conventional && (!inside || contents.length <= 1)) &&
      !packageInfo.codegenConfig &&
      !contents.includes('react-native.config.js')
    )
      continue;
    const entry = lock.packages?.['node_modules/' + name] ?? lock.dependencies?.[name];
    manifest.set(
      'package/' + name,
      digest(
        JSON.stringify([
          declared[name],
          entry?.version,
          entry?.integrity,
          packageInfo.version,
          stable(packageInfo.codegenConfig),
        ]),
      ),
    );
    dependencies++;
    if (!dir) continue;
    for (const folder of folders) walk(join(dir, folder));
    for (const folder of codegenRoots(dir, packageInfo.codegenConfig)) walk(folder, true);
    if (platform === 'ios')
      for (const pod of pods) if (!protectedName.test(pod)) add(join(dir, pod));
    if (contents.includes('react-native.config.js')) add(join(dir, 'react-native.config.js'));
  }
  const lines = [...manifest.keys()].sort().map((path) => [path, manifest.get(path)]);
  const fingerprint = digest(JSON.stringify([format, platform, lines]));
  const groups = evidence ? inputGroups([...new Map([...extra, ...lines])]) : undefined;
  return {
    fingerprint,
    format,
    platform,
    files,
    dependencies,
    runtimes,
    ...(groups && { groups }),
  };
}

// Expose fixed categories, never filenames, source text or dependency specifiers.
// Supplemental inputs only affect reviewed releases, preserving now-native-v1 pins.
function inputGroups(lines) {
  const groups = { host: [], build: [], dependencies: [], codegen: [], linking: [], sdk: [] };
  for (const entry of lines) {
    const [path] = entry;
    if (path.includes('/@kivri/react-native-sdk/')) groups.sdk.push(entry);
    else if (
      path === 'codegen' ||
      codegenFile(path.split('/').at(-1), 'ios') ||
      codegenFile(path.split('/').at(-1), 'android')
    )
      groups.codegen.push(entry);
    else if (/\/react-native\.config\.|\.spm-injected\.json$/.test(path))
      groups.linking.push(entry);
    else if (path.startsWith('package/') || path.startsWith('source/node_modules/'))
      groups.dependencies.push(entry);
    else if (
      /\.(?:kts|gradle|pbxproj|xcconfig|properties|plist|toml|entitlements|xml|resolved|lock)$|\/(?:Podfile|Package\.swift)$/.test(
        path,
      )
    )
      groups.build.push(entry);
    else groups.host.push(entry);
  }
  return Object.fromEntries(
    Object.entries(groups).map(([name, entries]) => [
      name,
      digest(JSON.stringify(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))),
    ]),
  );
}

export function nativeFingerprint(root, platform, edit, { evidence = false } = {}) {
  try {
    return compute(realpathSync(root), platform, edit, evidence);
  } catch (error) {
    if (error instanceof FingerprintError) throw error;
    throw new FingerprintError(
      'Cannot read native inputs. Check the project manifests and installed dependencies.',
    );
  }
}

function configAt(root) {
  try {
    return json(join(root, 'nowpush.config.json'), true);
  } catch {
    throw new FingerprintError(
      'Check nowpush.config.json. Use a regular JSON file in the project.',
    );
  }
}

export function validateFingerprint(result, expected, runtime) {
  if (expected !== undefined) {
    requireCheck(
      typeof expected === 'string' && validDigest.test(expected),
      'Expected a lowercase SHA-256 native fingerprint.',
    );
    requireCheck(result.fingerprint === expected, change);
  }
  if (runtime && result.runtimes.size)
    requireCheck(
      result.runtimes.size === 1 && result.runtimes.has(runtime),
      'Native loader runtime differs from the profile. Rebuild the correct binary.',
    );
}

export function checkCompatibility(
  root,
  platform,
  flags,
  { profile = configAt(root)[platform], release = false } = {},
) {
  const expected = flags['expected-fingerprint'];
  if (profile?.nativeFingerprint === undefined && expected === undefined) return;
  if (release) requireCheck(flags.runtime, 'A fingerprinted release requires --runtime.');
  if (profile && flags.runtime !== undefined)
    requireCheck(
      profile.runtime === flags.runtime,
      'Use the registered binary runtime for this platform.',
    );
  const result = nativeFingerprint(root, platform);
  validateFingerprint(result, profile?.nativeFingerprint, profile?.runtime ?? flags.runtime);
  validateFingerprint(result, expected);
  return result.fingerprint;
}

export async function fingerprint(pos, flags) {
  requireCheck(!pos.length, 'Use fingerprint -p ios|android [--record].');
  const root = realpathSync(resolve(flags['project-dir'] ?? '.'));
  const platform = flags.platform;
  const { runtimes, ...report } = nativeFingerprint(root, platform);
  const config = configAt(root);
  const profile = config[platform];
  if (profile && flags.runtime !== undefined)
    requireCheck(
      profile.runtime === flags.runtime,
      'Use the registered binary runtime for this platform.',
    );
  const result = { ...report, runtimes };
  validateFingerprint(result, profile?.nativeFingerprint, profile?.runtime);
  validateFingerprint(result, flags['expected-fingerprint']);
  if (flags.record) {
    requireCheck(
      profile && typeof profile.runtime === 'string' && profile.runtime.trim(),
      'Run init before recording a binary fingerprint.',
    );
    if (profile.nativeFingerprint === undefined) {
      profile.nativeFingerprint = report.fingerprint;
      writeFileSync(join(root, 'nowpush.config.json'), JSON.stringify(config, null, 2) + '\n');
    }
  }
  console.log(report.fingerprint);
  return { ok: true, ...report, recorded: !!profile?.nativeFingerprint };
}
