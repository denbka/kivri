import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { constants, copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const bundles = { ios: 'main.jsbundle', android: 'index.android.bundle' };
const compiler = {
  darwin: 'osx-bin/hermesc',
  linux: 'linux64-bin/hermesc',
  win32: 'win64-bin/hermesc.exe',
};

// Inputs are fixed by the test. Production CI must verify the exact source digests.
const versions = [
  { training: 'local', progress: 'local' },
  { training: 'repetition', progress: 'local' },
  { training: 'repetition', progress: 'summary' },
  { training: 'local', progress: 'summary' },
];

export function buildExample(dir, env) {
  const app = join(dir, 'app');
  const tools = join(app, 'node_modules');
  const example = new URL('../../example/', import.meta.url);
  cpSync(new URL('./composition/', import.meta.url), app, { recursive: true });
  for (const file of ['package.json', 'tsconfig.json', 'babel.config.js', 'metro.config.js']) {
    copyFileSync(new URL(file, example), join(app, file));
  }
  cpSync(new URL('node_modules/', example), tools, {
    recursive: true,
    verbatimSymlinks: true,
    mode: constants.COPYFILE_FICLONE,
  });

  const run = (binary, args) =>
    execFileSync(binary, args, {
      cwd: app,
      env,
      timeout: 120000,
      stdio: ['ignore', 'pipe', 'inherit'],
    });

  for (const [i, { training, progress }] of versions.entries()) {
    const sources =
      [
        "export { Training } from './training/" + training + "';",
        "export { Progress } from './progress/" + progress + "';",
      ].join('\n') + '\n';
    const screens = join(app, 'screens.ts');
    if (!i) assert.equal(readFileSync(screens, 'utf8'), sources);
    else writeFileSync(screens, sources);
    run(process.execPath, [join(tools, 'typescript/bin/tsc'), '--noEmit']);
    console.log('Building', training, progress);

    for (const [platform, file] of Object.entries(bundles)) {
      const prefix = join(dir, i + '-' + platform);
      const js = join(prefix + '-js', file);
      const hbc = join(prefix + '-hermes', file);
      for (const format of ['js', 'hermes']) {
        const input = prefix + '-' + format;
        mkdirSync(input);
        // This optional signed data file has no special meaning in ordinary delivery.
        if (i)
          writeFileSync(
            join(input, 'composition.json'),
            JSON.stringify({
              training: training === 'local' ? '2.4.0' : '2.5.0',
              progress: progress === 'local' ? '1.0.0' : '1.1.0',
            }),
          );
      }

      run(process.execPath, [
        join(tools, 'react-native/cli.js'),
        'bundle',
        '--platform',
        platform,
        '--dev',
        'false',
        '--max-workers',
        '2',
        '--entry-file',
        'index.tsx',
        '--bundle-output',
        js,
        '--assets-dest',
        prefix + '-js',
      ]);
      const body = readFileSync(js, 'utf8');
      assert.equal(body.includes('progress-v1'), progress === 'local');
      assert.equal(body.includes('progress-summary'), progress === 'summary');
      assert.equal(body.includes('training-local'), training === 'local');
      assert.equal(body.includes('training-repeat'), training === 'repetition');
      run(join(tools, 'hermes-compiler/hermesc', compiler[process.platform]), [
        '-O',
        '-Wno-undefined-variable',
        '-emit-binary',
        '-out',
        hbc,
        js,
      ]);
    }
  }
}
