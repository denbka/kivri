// Real Hermes bytecode from deterministic synthetic data. This fixture exercises
// transport only. Native compilation and patch application use the mobile drills.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, verify } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hermesCompiler } from '../../cli/src/hermes.mjs';

export const sha = (data) => createHash('sha256').update(data).digest('hex');

function compile(compiler, project, revision) {
  const values = Array.from({ length: 2048 }, (_, index) =>
    sha(String(index) + '-' + (index < 64 ? revision : 0)),
  );
  writeFileSync(
    join(project, 'index.js'),
    'globalThis.fixture = ' + JSON.stringify(values) + ';\n',
  );
  const output = 'input/index.android.bundle';
  execFileSync(compiler, ['-O', '-emit-binary', '-out', output, 'index.js'], {
    cwd: project,
    stdio: 'pipe',
    env: { PATH: process.env.PATH },
  });
  return readFileSync(join(project, output));
}

export function prepareCapacity({ origin, dir, cli, profile, configKey, releaseKey }) {
  const example = fileURLToPath(new URL('../../example', import.meta.url));
  const compiler = hermesCompiler(example, true);
  assert(compiler, 'Install the locked example dependencies first');
  const project = join(dir, 'capacity');
  const input = join(project, 'input');
  mkdirSync(input, { recursive: true });
  const device = { ...profile, runtime: 'android-capacity' };
  const pub = (key) => key.export({ type: 'spki', format: 'pem' }).trim();
  writeFileSync(
    join(project, 'nowpush.config.json'),
    JSON.stringify({
      android: {
        ...device,
        app: 'Fixture',
        deployment: 'Stage',
        server: origin,
        allowLocalHttp: true,
        publicKey: pub(releaseKey),
        configPublicKey: pub(configKey),
      },
    }),
    { mode: 0o600 },
  );
  function publish(sequence) {
    const bytes = compile(compiler, project, sequence);
    const release = cli(
      'release',
      'Fixture',
      'Stage',
      '-p',
      'android',
      '--runtime',
      device.runtime,
      '-t',
      device.appVersion,
      '--input',
      input,
      '--project-dir',
      project,
      '--sequence',
      String(sequence),
      '-k',
      join(dir, 'codepush-private.pem'),
    );
    assert(release.signed && release.approval === 'none' && release.sequence === sequence);
    return {
      hash: sha(bytes),
      size: bytes.length,
      label: release.label,
      installed: { label: release.label, sequence, packageHash: release.packageHash },
    };
  }
  const base = publish(1);
  const target = publish(2);
  assert.notEqual(base.hash, target.hash);

  function check({ values, update, configProof }, payload) {
    const meta = update && [update.label, update.proof, update.isMandatory, update.description];
    assert.equal(Object.keys(values).length, 12);
    assert(configProof.expires > Date.now() / 1000);
    const message = JSON.stringify(['now-config-v1', configProof.expires, payload, values, meta]);
    assert(
      verify(
        'sha256',
        Buffer.from(message),
        configKey,
        Buffer.from(configProof.signature, 'base64'),
      ),
    );
    if (payload.sequence === 2) {
      assert.equal(update, null);
      return;
    }
    assert.equal(update.label, target.label);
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
    const { ota, contentHash } = JSON.parse(Buffer.from(data, 'base64url'));
    assert.equal(contentHash, target.installed.packageHash);
    assert.equal(ota.sequence, 2);
    assert.equal(ota.runtime, device.runtime);
    assert.equal(ota.platform, device.platform);
    const patch = ota.bsdiff?.find((row) => row.base === base.hash);
    assert(patch?.hash && patch.size > 192 && patch.size < target.size);
    assert.equal(update.files.length, 1);
    const [file] = update.files;
    assert.equal(file.hash, target.hash);
    assert.equal(file.size, target.size);
    return { patch, file };
  }
  return { device, base, target, check };
}
