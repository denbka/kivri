import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { CheckError } from './checks.mjs';

const stat = (file) => lstatSync(file, { throwIfNoEntry: false });
const sdk = '@kivri/react-native-sdk';
const loaders = [
  '@now-codepush/sdk',
  'react-native-rovi',
  'react-native-code-push',
  '@revopush/react-native-code-push',
  'expo-updates',
  '@hot-updater/react-native',
  '@codemagic/react-native-patch',
  'react-native-ota-hot-update',
];
const lockfiles = {
  npm: ['package-lock.json', 'npm-shrinkwrap.json'],
  yarn: ['yarn.lock'],
  pnpm: ['pnpm-lock.yaml', 'pnpm-workspace.yaml'],
  bun: ['bun.lockb', 'bun.lock'],
};

// Inspect ordinary manifests only. Never load react-native.config.js, run a
// package manager, or print an arbitrary dependency spec from the checkout.
function manifest(dir) {
  const file = join(dir, 'package.json');
  const info = stat(file);
  if (!info) return {};
  if (!info.isFile() || info.size > 2_000_000)
    throw new CheckError('Use a regular package.json in the app and workspace.');
  try {
    const pkg = JSON.parse(readFileSync(file, 'utf8'));
    if (pkg && typeof pkg === 'object' && !Array.isArray(pkg)) return pkg;
  } catch {
    // Parser errors may contain secrets from the input.
  }
  throw new CheckError('Check package.json in the app and workspace.');
}

function inWorkspace(root, dir, workspaces) {
  if (stat(join(dir, 'pnpm-workspace.yaml'))) return true;
  if (!workspaces) return false;
  const patterns = workspaces.packages ?? workspaces;
  if (dir === root || !Array.isArray(patterns)) return true;
  const path = relative(dir, root).split(sep).join('/');
  // Only rule out membership for unambiguous literal lists. Leave complex
  // glob evaluation and installation to the workspace package manager.
  return patterns.some(
    (item) =>
      typeof item !== 'string' ||
      /[^a-zA-Z0-9._/-]/.test(item) ||
      item.replace(/^\.\//, '').replace(/\/$/, '') === path,
  );
}

function packageTools(root, pkg) {
  const found = new Set();
  let workspace = false;
  let shrinkwrap = false;
  for (let dir = root; dir !== dirname(dir); dir = dirname(dir)) {
    const current = dir === root ? pkg : manifest(dir);
    const member = inWorkspace(root, dir, current.workspaces);
    if (dir === root || member) {
      workspace ||= member;
      shrinkwrap ||= !!stat(join(dir, 'npm-shrinkwrap.json'));
      for (const [tool, files] of Object.entries(lockfiles))
        if (files.some((file) => stat(join(dir, file)))) found.add(tool);
      if (current.packageManager !== undefined) {
        const tool = String(current.packageManager).split('@')[0];
        found.add(Object.hasOwn(lockfiles, tool) ? tool : 'unknown');
      }
    }
    if (member || stat(join(dir, '.git'))) break;
  }
  const manager = found.size > 1 ? 'mixed' : ([...found][0] ?? 'npm');
  return { manager, workspace, canInstall: manager === 'npm' && !workspace && !shrinkwrap };
}

function iosBuild(ios) {
  const projects = readdirSync(ios, { withFileTypes: true }).filter(
    (entry) => entry.isDirectory() && entry.name.endsWith('.xcodeproj'),
  );
  // RN 0.89 deliberately keeps Podfile after spm add --deintegrate.
  const injected = projects.filter((p) => stat(join(ios, p.name, '.spm-injected.json')));
  if (injected.length) return projects.length === 1 ? 'SwiftPM' : 'custom';
  return stat(join(ios, 'Podfile'))?.isFile() ? 'CocoaPods' : 'custom';
}

export function integrationInfo(root) {
  const pkg = manifest(root);
  const tools = packageTools(root, pkg);
  const dependencies = [pkg.dependencies, pkg.devDependencies, pkg.optionalDependencies];
  const conflicts = loaders.filter((name) =>
    dependencies.some(
      (deps) =>
        Object.hasOwn(deps ?? {}, name) ||
        Object.values(deps ?? {}).some(
          (spec) =>
            typeof spec === 'string' &&
            (spec === 'npm:' + name || spec.startsWith('npm:' + name + '@')),
        ),
    ),
  );
  const builds = {};
  const ios = join(root, 'ios');
  if (stat(ios)?.isDirectory()) builds.ios = iosBuild(ios);
  if (stat(join(root, 'android'))?.isDirectory()) builds.android = 'Gradle';
  const version = pkg.dependencies?.['react-native'];
  const reactNative =
    typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version) ? version : null;
  return { ...tools, builds, reactNative, conflicts, sdkDeclared: !!pkg.dependencies?.[sdk] };
}

export function describeIntegration(info) {
  const builds = Object.entries(info.builds).map(([os, build]) => os + ' ' + build);
  return [
    info.reactNative ? 'React Native ' + info.reactNative : 'React Native',
    info.manager + (info.workspace ? ' workspace' : ''),
    ...builds,
    info.conflicts.length
      ? 'OTA: ' + info.conflicts.join(', ')
      : info.sdkDeclared
        ? 'Kivri SDK declared'
        : 'No known OTA dependency',
  ].join(' · ');
}

export function requireIntegration(info, install) {
  let reason;
  if (info.conflicts.length) {
    reason =
      'Replace the old SDK (' +
      info.conflicts.join(', ') +
      ') in a clean checkout. Remove its native loader and JS startup hook, then rebuild with one OTA client. Keep existing binaries on their original server.';
  } else if (install && !info.canInstall) {
    reason =
      'Automatic SDK installation requires a standalone npm app. Install the matching @kivri/react-native-sdk archive with the project package manager in the app workspace, then retry init --dry-run.';
  }
  if (reason) {
    const error = new CheckError(reason);
    error.integration = info;
    throw error;
  }
}

export function iosStep(info) {
  switch (info.builds.ios) {
    case 'SwiftPM':
      return 'Run npx --no-install react-native spm update from the app root.';
    case 'CocoaPods':
      return 'Run pod install in ios/.';
    default:
      return 'Check the Xcode target and link NowPush using the app’s native dependency manager.';
  }
}
