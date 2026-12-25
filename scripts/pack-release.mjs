import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkPackageLicense } from './check-licenses.mjs';
import { prepareLocal } from './prepare-local.mjs';

function npmPack(cwd, scratch, ...args) {
  // Packing local sources needs no credentials, registry or shared npm cache.
  const { PATH, SystemRoot, ComSpec, PATHEXT } = process.env;
  return execFileSync(
    'npm',
    ['pack', '--offline', '--ignore-scripts', '--no-update-notifier', ...args],
    {
      cwd,
      encoding: 'utf8',
      stdio: 'pipe',
      env: {
        PATH,
        SystemRoot,
        ComSpec,
        PATHEXT,
        HOME: scratch,
        USERPROFILE: scratch,
        npm_config_cache: join(scratch, '.npm'),
        npm_config_userconfig: devNull,
      },
    },
  );
}

function prepare(project, stage, dir) {
  // Use npm's file selection, but never pick up stale output from the workspace.
  const preview = npmPack(project, dir, '--dry-run', '--json');
  const [{ files, filename }] = JSON.parse(preview);
  // Local release candidates use -rc.N. The publication workflow accepts stable tags only.
  const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
  assert(/^\d+\.\d+\.\d+(?:-rc\.[1-9]\d*)?$/.test(version));
  const name = project === 'sdk' ? 'kivri-react-native-sdk' : 'kivri-cli';
  assert.equal(filename, name + '-' + version + '.tgz');

  for (const { path } of files) {
    if (path.startsWith('dist/')) continue;
    assert(/^[a-zA-Z0-9_.\/-]+$/.test(path) && !path.split('/').includes('..'));
    assert(lstatSync(join(project, path)).isFile(), 'Review non-regular file in ' + project);
    const output = join(stage, path);
    mkdirSync(dirname(output), { recursive: true });
    copyFileSync(join(project, path), output);
    const executable =
      path === 'bin/kivri.mjs' || (project === 'sdk' && path === 'scripts/bundle-ios.sh');
    chmodSync(output, executable ? 0o755 : 0o644);
  }

  if (project === 'sdk') {
    // Use the installed, locked compiler. npm preserves file mode differences
    // in the tarball, so normalize generated files too, only in the private copy.
    const dist = join(stage, 'dist');
    execFileSync(
      process.execPath,
      ['sdk/node_modules/typescript/bin/tsc', '-p', 'sdk', '--outDir', dist],
      {
        stdio: 'inherit',
      },
    );
    for (const file of readdirSync(dist, { recursive: true, withFileTypes: true }))
      if (file.isFile()) chmodSync(join(file.parentPath, file.name), 0o644);
  }
  if (project === 'cli') {
    const manifest = join(stage, 'package.json');
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
    pkg.files.push('local');
    writeFileSync(manifest, JSON.stringify(pkg, null, 2) + '\n');
    prepareLocal(
      join(stage, 'local'),
      join(dir, 'kivri-react-native-sdk-' + pkg.version + '.tgz'),
    );
  }
  return filename;
}

function pack(project, dir) {
  const stage = mkdtempSync(join(tmpdir(), 'now-package-'));
  try {
    const filename = prepare(project, stage, dir);
    npmPack(stage, dir, '--pack-destination', dir, '--silent');
    const archive = join(dir, filename);
    checkPackageLicense(project, archive);
    return filename;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

// Compile both payloads into private directories. The CLI must include the
// SDK just built here, even if an older archive is present in artifacts/.
function build(dir) {
  const files = ['sdk', 'cli'].map((project) => pack(project, dir));
  const checksums = files.map(
    (name) =>
      createHash('sha256')
        .update(readFileSync(join(dir, name)))
        .digest('hex') +
      '  ' +
      name,
  );
  writeFileSync(join(dir, 'SHA256SUMS'), checksums.join('\n') + '\n', { flag: 'wx' });
  return [...files, 'SHA256SUMS'];
}

export function verifyReleaseArchives(snapshot) {
  const scratch = mkdtempSync(join(tmpdir(), 'kivri-rebuild-'));
  try {
    for (const file of build(scratch)) {
      const packed = snapshot.get('artifacts/' + file);
      assert(
        packed && packed.equals(readFileSync(join(scratch, file))),
        'Archive differs from a fresh build. Repeat pack:release and verify ' + file,
      );
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const dir = resolve('artifacts');
  mkdirSync(dir, { recursive: true });
  assert(lstatSync(dir).isDirectory(), 'Review the artifacts directory');
  const scratch = mkdtempSync(join(dir, '.packing-'));
  try {
    // Replace the checksum list last, after both builds and license checks.
    for (const file of build(scratch)) {
      renameSync(join(scratch, file), join(dir, file));
      console.log(file);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
