// The npm CLI is MIT. Its optional, separately licensed local Console and server
// are shipped as data. Only init installs their locked production dependencies.
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  readdirSync,
  chmodSync,
  writeFileSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const run = (bin, args, cwd = root) =>
  execFileSync(bin, args, { cwd, encoding: 'utf8', stdio: 'pipe' });

export function prepareLocal(target, sdkFile) {
  function copy(file, name = file) {
    mkdirSync(dirname(join(target, name)), { recursive: true });
    copyFileSync(join(root, file), join(target, name));
  }
  for (const name of [
    'package.json',
    'server/package.json',
    'admin/package.json',
    'cli/package.json',
    'LICENSE',
    'LICENSES/Apache-2.0.txt',
    'server/prisma/schema.prisma',
  ])
    copy(name);
  // Preserve the installed runtime path for existing local Console clients.
  copy('src/local-service.mjs', 'scripts/local-service.mjs');
  // npm excludes package-lock.json from tarballs.
  copy('package-lock.json', 'workspace.lock');
  if (sdkFile) {
    copyFileSync(sdkFile, join(target, 'sdk.tgz'));
    run(process.execPath, [
      'node_modules/typescript/bin/tsc',
      '-p',
      'server/tsconfig.build.json',
      '--incremental',
      'false',
      '--sourceMap',
      'false',
      '--outDir',
      join(target, 'server/dist'),
    ]);
    run(
      process.execPath,
      [
        join(root, 'admin/node_modules/vite/bin/vite.js'),
        'build',
        '--outDir',
        join(target, 'admin/dist'),
      ],
      join(root, 'admin'),
    );
  } else {
    // Source development runs use the workspace builds. Never read arbitrary
    // adjacent files when a packaged CLI lacks its local payload.
    for (const file of [
      'admin/dist/index.html',
      'server/dist/app.module.js',
      'sdk/dist/index.js',
    ])
      if (!existsSync(join(root, file)))
        throw new Error(
          'Build the workspace first with npm run build, npm run console:build and npm run sdk:build.',
        );
    for (const dir of ['server/dist', 'admin/dist'])
      cpSync(join(root, dir), join(target, dir), {
        recursive: true,
        filter: (path) => !/\.(?:map|tsbuildinfo)$/.test(path),
      });
    const file = run(
      'npm',
      ['pack', '--ignore-scripts', '--silent', '--pack-destination', target],
      join(root, 'sdk'),
    ).trim();
    renameSync(join(target, file), join(target, 'sdk.tgz'));
  }
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  writeFileSync(
    join(target, 'NOTICE.txt'),
    'kivri ' +
      version +
      '\nConsole and server: FSL-1.1-ALv2. See LICENSE and LICENSES/Apache-2.0.txt.\nCLI and SDK: MIT. See the respective package licenses.\n',
  );
  for (const file of readdirSync(target, { recursive: true, withFileTypes: true }))
    if (file.isFile()) chmodSync(join(file.parentPath, file.name), 0o644);
}
