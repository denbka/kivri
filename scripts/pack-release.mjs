import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { checkPackageLicense } from './check-licenses.mjs';
import { prepareLocal } from './prepare-local.mjs';

const dir = resolve('artifacts');
mkdirSync(dir, { recursive: true });

function prepare(project, stage) {
  // Use npm's file selection, but never pick up stale output from the workspace.
  const preview = execFileSync('npm', ['pack', '--dry-run', '--ignore-scripts', '--json'], {
    cwd: project,
    encoding: 'utf8',
  });
  const [{ files, filename }] = JSON.parse(preview);
  // Local release candidates use -rc.N. The publication workflow accepts stable tags only.
  const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
  assert(/^\d+\.\d+\.\d+(?:-rc\.[1-9]\d*)?$/.test(version));
  const name = project === 'sdk' ? 'kivri-react-native-sdk' : 'kivri-cli';
  assert.equal(filename, name + '-' + version + '.tgz');

  for (const { path } of files) {
    if (path.startsWith('dist/')) continue;
    assert(/^[a-zA-Z0-9_.\/-]+$/.test(path) && !path.split('/').includes('..'));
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

function pack(project) {
  const stage = mkdtempSync(join(tmpdir(), 'now-package-'));
  try {
    const filename = prepare(project, stage);
    execFileSync('npm', ['pack', '--ignore-scripts', '--pack-destination', dir, '--silent'], {
      cwd: stage,
      stdio: 'inherit',
    });
    const archive = join(dir, filename);
    checkPackageLicense(project, archive);
    const data = readFileSync(archive);
    return createHash('sha256').update(data).digest('hex') + '  ' + filename;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

const checksums = ['sdk', 'cli'].map(pack);
writeFileSync(join(dir, 'SHA256SUMS'), checksums.join('\n') + '\n');
