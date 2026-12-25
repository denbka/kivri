// Forked only by the transition test. No ports, paths or credentials come
// from the parent. The two servers never share a process environment.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createSandbox } from '../../src/sandbox.mjs';

assert(process.send && process.connected);
let fixture;
let step = 'startup';
try {
  fixture = await createSandbox({ empty: true });
  const { server, manage, config, appKey, dir, put } = fixture;
  assert.match(server, /^http:\/\/127\.0\.0\.1:\d+$/);
  process.env.STRICT_DELIVERY = 'false';
  process.env.PUBLIC_BASE_URL = server;
  await fixture.restart(config);

  step = 'create legacy target';
  const target = ['Wallet', 'Staging'];
  await manage('app', 'add', target[0]);
  await manage('app', 'signing', target[0], '--public-key', appKey.pem);
  const { key } = await manage('deployment', 'add', ...target);
  const input = join(dir, 'input');
  mkdirSync(input);
  put('input/main.jsbundle', 'globalThis.fixture = "zip";');
  step = 'sign ZIP';
  const row = await manage(
    'release',
    ...target,
    '-p',
    'ios',
    '-t',
    '1.0.0',
    '--input',
    input,
    '-k',
    appKey.key,
  );
  assert(row.signed && !row.runtime && row.approval === 'none');

  let finish;
  const closed = new Promise((resolve) => {
    finish = resolve;
  });
  process.once('disconnect', finish);
  process.once('message', async (message) => {
    try {
      assert.equal(message, 'pause');
      await manage(
        'patch',
        ...target,
        row.label,
        '--revision',
        String(row.revision),
        '--disabled',
      );
      process.send({ paused: true });
    } catch {
      process.send({ failed: 'pause' });
    }
  });
  if (process.connected) {
    process.send({
      server,
      key,
      publicKey: appKey.publicKey,
      packageHash: row.packageHash,
      blobSha256: row.blobSha256,
    });
    await closed;
  }
} catch {
  if (process.connected) process.send({ failed: step });
  process.exitCode = 1;
} finally {
  await fixture?.close();
  if (process.connected) process.disconnect();
}
