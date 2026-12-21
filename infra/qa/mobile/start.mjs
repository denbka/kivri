import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { createSandbox } from '../../../scripts/sandbox.mjs';
import { prepare, bundle } from './prepare.mjs';
import { provision } from './scenario.mjs';
import { provisionExample } from './example.mjs';

const manual = ['ios', 'android', 'both'];
const args = process.argv.slice(2);
const example = args[0] === '--example';
if (example) args.shift();
const mode = args[0] ?? 'both';
if (args.length > 1 || !manual.includes(mode))
  throw Error('Usage: npm run demo:' + (example ? 'example' : 'mobile') + ' -- ios|android|both');
const platforms = mode === 'both' ? manual.slice(0, 2) : [mode];
const env = { PATH: process.env.PATH, HOME: process.env.HOME, CI: '1' };
const dir = mkdtempSync(join(realpathSync(tmpdir()), 'now-rn-'));
let sandbox;
let input;
try {
  const project = prepare(dir, platforms, env, { example });
  sandbox = await createSandbox();
  const setup = example ? provisionExample : provision;
  const session = await setup(sandbox, project, platforms);
  execFileSync(
    process.execPath,
    [join(project.app, 'node_modules/typescript/bin/tsc'), '--noEmit'],
    { cwd: project.app, env, stdio: 'inherit' },
  );
  if (!example) for (const platform of platforms) bundle(dir, project.app, platform, env);
  console.log('Release project', project.app);
  console.log(
    'Build instructions in',
    example ? 'example/README.md' : 'infra/qa/mobile/README.md',
  );
  if (example && platforms.includes('ios'))
    console.log(
      'From the Release project with a test simulator: (cd ios && pod install) && npm run ios:release',
    );
  if (platforms.includes('android')) {
    const port = new URL(sandbox.server).port;
    console.log('Android loopback mapping: adb reverse tcp:' + port + ' tcp:' + port);
    if (example)
      console.log('From the Release project with one test emulator: npm run android:release');
  }
  console.log(
    'After launching the app, type ' + platforms.join(' or ') + ' for the next release.',
  );
  console.log('Use stats to see launches, or quit to remove the temporary workspace.');
  input = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: process.stdin.isTTY,
  });
  const stop = () => input.close();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  input.once('SIGINT', stop);
  for await (const line of input) {
    const cmd = line.trim();
    if (cmd === 'quit') break;
    if (cmd === 'stats') console.log(JSON.stringify(await session.stats()));
    else if (platforms.includes(cmd)) {
      const release = await session.next(cmd, dir);
      console.log(JSON.stringify(release));
      if (example)
        console.log('Tap Check for updates. After verification, fully close and reopen the app.');
      else
        console.log(
          'Cold launch twice.' + (release.sequence === 5 ? ' Launch once more to recover.' : ''),
        );
    } else console.log([...platforms, 'stats', 'quit'].join(' | '));
  }
} finally {
  input?.close();
  try {
    await sandbox?.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
