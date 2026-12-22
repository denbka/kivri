import { splitFixture } from './split.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cliPath = fileURLToPath(new URL('../../cli/bin/kivri.mjs', import.meta.url));
const sha = (data) => createHash('sha256').update(data).digest('hex');
const prefix = '/management/apps/Fixture/deployments/Stage/';
const asset = Buffer.alloc(32 * 1024, 23);
const shared = Array.from({ length: 2048 }, (_, i) => '// ' + sha(String(i)) + '\n').join('');
const bundle = (sequence) => Buffer.from(shared + 'export default ' + sequence + ';\n');

async function measure(n, concurrency, action) {
  let index = 0,
    errors = 0;
  const times = [];

  async function worker() {
    while (index < n) {
      const i = index++;
      const start = performance.now();
      try {
        await action(i);
        times.push(performance.now() - start);
      } catch {
        errors++;
      }
    }
  }
  const start = performance.now();
  await Promise.all(Array.from({ length: concurrency }, worker));
  const elapsed = performance.now() - start;
  times.sort((a, b) => a - b);
  const p = (q) => Number(times[Math.ceil(times.length * q) - 1]?.toFixed(2));
  const report = {
    n,
    concurrency,
    errors,
    errorRate: errors / n,
    rps: Math.round((1000 * times.length) / elapsed),
    p50Ms: p(0.5),
    p95Ms: p(0.95),
    p99Ms: p(0.99),
  };
  assert.equal(errors, 0, JSON.stringify(report));
  return report;
}

export async function exercise(source, target, dir, admin, configKey) {
  let origin = source.start();
  const asKey =
    (key) =>
    (...args) =>
      JSON.parse(
        execFileSync(process.execPath, [cliPath, ...args, '--json'], {
          cwd: dir,
          env: {
            PATH: process.env.PATH,
            HOME: dir,
            CODEPUSH_SERVER_URL: origin,
            CODEPUSH_ACCESS_KEY: key,
          },
          encoding: 'utf8',
          timeout: 60000,
          stdio: 'pipe',
        }),
      );
  const cli = asKey(admin);
  const api = async (path, body, method = body ? 'POST' : 'GET', key = admin, expected = 200) => {
    const response = await fetch(origin + path, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: {
        'content-type': 'application/json',
        ...(path.startsWith('/management') ? { authorization: 'Bearer ' + key } : {}),
      },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, expected, path);
    return response.json();
  };
  assert.equal((await api('/health')).db, 'ok');
  assert.equal((await api('/auth/oidc')).enabled, false);
  cli('keygen', '--bits', '2048', '--out', dir);
  const releaseKey = createPublicKey(readFileSync(join(dir, 'codepush-public.pem')));
  assert(!releaseKey.equals(configKey));
  cli('app', 'add', 'Fixture');
  cli('app', 'signing', 'Fixture', '--public-key', join(dir, 'codepush-public.pem'));
  const { key: deploymentKey } = cli('deployment', 'add', 'Fixture', 'Stage');
  const { token: reviewer } = cli(
    'keys',
    'create',
    'qa-reviewer',
    '--role',
    'approver',
    '--scope',
    JSON.stringify({ app: 'Fixture', deployments: ['Stage'] }),
  );
  const profile = {
    deploymentKey,
    appVersion: '1.0.0',
    runtime: 'android-1',
    platform: 'android',
  };
  const archives = [],
    hashes = [];
  const input = join(dir, 'input');
  mkdirSync(join(input, 'assets'), { recursive: true });
  for (let i = 0; i < 12; i++) {
    const setting =
      i < 10
        ? { kind: 'flag', value: true, rollout: 50 }
        : { kind: 'config', value: { limit: i } };
    const proposed = await api(
      prefix + 'settings/k' + i,
      { ...setting, owner: 'Fixture', revision: 0 },
      'PUT',
    );
    assert.equal(proposed.status, 'pending');
    const result = await api(
      prefix + 'setting-changes/' + proposed.id + '/review',
      { decision: 'approve', revision: 0 },
      'POST',
      reviewer,
      201,
    );
    assert.equal(result.status, 'approved');
  }
  const resolve = async (id, sequence = 2, label = 'v' + sequence) => {
    const payload = { ...profile, nonce: randomUUID(), clientUniqueId: id };
    const { update, values, configProof } = await api('/device/resolve', payload);
    assert.equal(update.label, label);
    assert.equal(Object.keys(values).length, 12);
    assert.equal(values.k11.value.limit, 11);
    assert(configProof.expires > Date.now() / 1000);
    const signed = JSON.stringify([
      'now-config-v1',
      configProof.expires,
      payload,
      values,
      [update.label, update.proof, update.isMandatory, update.description],
    ]);
    assert(
      verify(
        'sha256',
        Buffer.from(signed),
        configKey,
        Buffer.from(configProof.signature, 'base64'),
      ),
    );
    const [header, data, sig] = update.proof.split('.');
    assert.equal(JSON.parse(Buffer.from(header, 'base64url')).alg, 'RS256');
    assert(
      verify(
        'sha256',
        Buffer.from(header + '.' + data),
        releaseKey,
        Buffer.from(sig, 'base64url'),
      ),
    );
    const { contentHash, ota } = JSON.parse(Buffer.from(data, 'base64url'));
    assert.equal(contentHash, hashes[sequence - 1]);
    assert.equal(ota.sequence, sequence);
    assert.equal(ota.runtime, profile.runtime);
    assert.equal(ota.platform, profile.platform);
    assert(
      ota.deployments.includes('Stage') &&
        ota.app === 'Fixture' &&
        ota.expires > Date.now() / 1000,
    );
    return update;
  };

  async function reconstruct(sequence, sample = asset, label) {
    const update = await resolve('warm-0', sequence, label);
    const files = new Map([
      ['CodePush/index.android.bundle', bundle(sequence)],
      ['CodePush/assets/sample.bin', sample],
    ]);
    for (const file of update.files) {
      const parts = [];
      for (const hash of file.chunks) {
        assert.match(hash, /^[a-f0-9]{64}$/);
        const response = await fetch(origin + '/device/chunks/' + hash, {
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
        });
        assert.equal(response.status, 200);
        const bytes = Buffer.from(await response.arrayBuffer());
        assert.equal(sha(bytes), hash);
        parts.push(bytes);
      }
      const bytes = Buffer.concat(parts);
      assert.equal(sha(bytes), file.hash);
      assert(files.has(file.path) && bytes.equals(files.get(file.path)));
      files.delete(file.path);
    }
    assert.equal(files.size, 0);
  }
  async function upload(sequence, sample) {
    writeFileSync(join(input, 'assets', 'sample.bin'), sample);
    writeFileSync(join(input, 'index.android.bundle'), bundle(sequence));
    const zip = join(dir, 'v' + sequence + '.zip');
    const { packageInfo } = cli(
      'release',
      'Fixture',
      'Stage',
      '-p',
      'android',
      '--runtime',
      profile.runtime,
      '-t',
      '1.0.x',
      '--input',
      input,
      '--project-dir',
      dir,
      '--sequence',
      String(sequence),
      '-k',
      join(dir, 'codepush-private.pem'),
      '--out',
      zip,
    );
    const preview = await api(prefix + 'preview', packageInfo);
    assert.equal(preview.signature, 'verified');
    assert(preview.ok);
    const archive = readFileSync(zip);
    archives.push(sha(archive));
    const row = cli('upload', 'Fixture', 'Stage', zip);
    assert(row.signed);
    assert.equal(row.blobSha256, archives.at(-1));
    hashes.push(row.packageHash);
    return { row, size: archive.length };
  }

  for (const sequence of [1, 2]) {
    const { row } = await upload(sequence, asset);
    await reconstruct(sequence);
    const event = (id, type) =>
      api('/device/events', {
        ...profile,
        clientUniqueId: 'report-' + id,
        subject: row.label,
        type,
      });
    for (let i = 0; i < 25; i++) await event(i, 'ready');
    if (sequence === 2) await event(0, 'crash');
  }
  const comparison = async () => {
    const result = await api(prefix + 'comparison?label=v2&baseline=v1');
    assert.equal(result.status, 'regression');
    assert.equal(result.delta.failurePp, 4);
  };
  const settings = async () => {
    const list = await api(prefix + 'settings');
    assert.equal(list.length, 12);
    assert(list.every((row) => row.lifecycle.status === 'active'));
  };
  for (let i = 0; i < 10; i++) await resolve('warm-' + i);
  const latency = {
    resolve: await measure(500, 10, (i) => resolve('measured-' + i)),
    comparison: await measure(100, 5, comparison),
    settings: await measure(100, 5, settings),
  };
  const split = await splitFixture({
    cli,
    asKey,
    dir,
    releaseKey,
    configKey,
    reviewer,
    deploymentKey,
  });
  split.registry();
  const { assembled, readMs } = await source.readThroughReplica(async () => {
    const startRead = performance.now();
    const assembled = await split.launch(origin, 1);
    return { assembled, readMs: Math.round(performance.now() - startRead) };
  });
  source.verifyStorage();
  const original = source.inspect();
  assert.deepEqual(original.archives.slice(0, 2), archives);
  assert.equal(original.reach, 511);
  assert.equal(original.running, 513);
  assert.equal(original.settings, 12);
  assert.equal(original.reports, 53);
  const snapshot = await source.readThroughReplica(() => source.save());
  target.badArchive(snapshot);
  const startRestore = performance.now();
  target.prepare();
  target.restore(snapshot);
  origin = target.start();
  target.verifyStorage();
  assert.deepEqual(target.inspect(), original);
  assert.equal((await api('/health')).db, 'ok');
  await comparison();
  await settings();
  await reconstruct(2);
  split.registry();
  assert.equal(await split.launch(origin, 1), assembled);
  const restoreMs = Math.round(performance.now() - startRestore);
  split.finish();
  assert.notEqual(await split.launch(origin, 2), assembled);
  // A larger multipart request exercises Nginx's writable temporary path on
  // a read-only system. Check the same bytes via the proxy after upload.
  const proxy = await target.console();
  let proxyUploadBytes;
  if (proxy) {
    origin = proxy;
    const sample = randomBytes(2 * 1024 * 1024);
    const { row, size } = await upload(3, sample);
    assert.equal(row.label, 'v5');
    assert(size > 2 * 1024 * 1024);
    await reconstruct(3, sample, row.label);
    proxyUploadBytes = size;
    console.log('Verified signed upload and all reconstructed blocks through the console proxy');
  }
  const { archives: digests, ...info } = original;
  return {
    ...info,
    verifiedArchives: digests.length,
    restored: true,
    verifiedBackup: true,
    resumedReview: true,
    proxyUploadBytes,
    readMs,
    restoreMs,
    latency,
  };
}
