import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { inventories } from './dependency-projects.mjs';
import { checkGradle } from './gradle-check.mjs';

// Only reviewed lifecycle scripts. Changing even the patch version needs a review.
const reviewed = new Set([
  '@parcel/watcher@2.6.0',
  '@prisma/client@5.22.0',
  '@prisma/engines@5.22.0',
  'prisma@5.22.0',
  'fsevents@2.3.3',
]);

const projects = Object.keys(inventories);
const registry = 'https://registry.npmjs.org';
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const sampleSdk = '@kivri/react-native-sdk';
const localSdk = 'file:../sdk';

function checkManifest(directory) {
  const pkg = json(join(directory, 'package.json'));
  for (const [name, version] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
    if (directory === 'example' && name === sampleSdk && version === localSdk) continue;
    if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version))
      throw new Error('Pin an exact version for ' + directory + ' / ' + name);
  }
}

function checkLock(directory) {
  const { packages } = json(join(directory, 'package-lock.json'));
  let count = 0;

  // Only the sample consumes the SDK directly from this checkout. Its actual
  // dependencies still go through the registry checks below.
  if (directory === 'example') {
    const sdk = json('sdk/package.json');
    const installed = packages['node_modules/' + sampleSdk];
    if (
      json('example/package.json').dependencies?.[sampleSdk] !== localSdk ||
      packages['']?.dependencies?.[sampleSdk] !== localSdk ||
      sdk.name !== sampleSdk ||
      installed?.resolved !== localSdk ||
      installed.link ||
      installed.hasInstallScript ||
      installed.version !== sdk.version ||
      !isDeepStrictEqual(installed.dependencies, sdk.dependencies)
    )
      throw new Error('Review the local SDK in example/package-lock.json');
  }

  for (const [path, dep] of Object.entries(packages)) {
    if (directory === 'example' && path === 'node_modules/' + sampleSdk) continue;
    if (!path.includes('node_modules/')) {
      if (path && !(directory === '.' && ['cli', 'admin', 'server'].includes(path)))
        throw new Error('Review local package in ' + directory);
      continue;
    }
    if (
      dep.link &&
      directory === '.' &&
      ['cli', 'admin', 'server'].includes(dep.resolved) &&
      path === 'node_modules/' + packages[dep.resolved]?.name
    )
      continue;

    const name = dep.name ?? path.split('node_modules/').pop();
    const id = name + '@' + dep.version;
    if (!/^sha512-[A-Za-z0-9+/]{86}==$/.test(dep.integrity))
      throw new Error('Review SHA-512 for ' + id);
    const url = new URL(dep.resolved);
    if (
      url.origin !== registry ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !url.pathname.startsWith('/' + name + '/-/')
    )
      throw new Error('Review registry for ' + id);
    if (dep.hasInstallScript && !reviewed.has(id))
      throw new Error('Review install script for ' + id);
    count++;
  }

  console.log(directory, count, 'locked registry packages');
}

for (const project of [...projects, 'admin', 'server', 'cli']) checkManifest(project);
for (const project of projects) checkLock(project);
checkGradle('example/android');
console.log('Android wrapper and Gradle distribution settings verified');
if (process.argv.includes('--offline')) process.exit(0);

// Ask npm to verify registry signatures and any available provenance in each installed tree.
for (const cwd of projects) {
  for (const args of [['audit'], ['audit', 'signatures']]) {
    execFileSync(
      process.execPath,
      [process.env.npm_execpath, ...args, '--registry=' + registry],
      { cwd, stdio: 'inherit' },
    );
  }
}
