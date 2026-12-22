import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { isolated } from './fixtures/isolated.mjs';

const cli = fileURLToPath(new URL('../cli/bin/kivri.mjs', import.meta.url));
const exec = promisify(execFile);

// E2E AIRGAP-01 AIRGAP-02 AIRGAP-03 AIRGAP-04 AIRGAP-05 AIRGAP-06 AIRGAP-07 AIRGAP-08
test('a separate release job signs a reviewed module set without registry credentials or network', async (t) => {
  const { dir, put, signer, appKey, manage, scoped, cli: asKey } = await isolated(t);
  const target = ['Wallet', 'Prod'];
  const runtime = 'ios-split';
  const module = (name, ...args) => ['module', name, ...target, ...args, '--runtime', runtime];
  const training = signer('training');
  const policy = {
    mode: 'split',
    platform: 'ios',
    contract: '1.0.0',
    hostTeam: 'platform',
    modules: { training: { team: 'practice', publicKey: training.publicKey } },
  };
  const policyArg = ['--policy', '@' + put('policy.json', policy)];
  await manage(...module('policy'), ...policyArg, '--revision', '0');
  const builder = asKey(await scoped('composer', 'ci'));
  const viewer = asKey(await scoped('fetcher', 'viewer'));
  await manage(
    ...module('publish', 'training'),
    ...policyArg,
    '--version',
    '1.0.0',
    '-k',
    training.key,
    '--file',
    put('training.js', 'module.exports="practice";'),
  );
  const lock = await viewer(...module('plan'), '--set', '{"training":"1.0.0"}');
  assert.match(lock.policyHash, /^[a-f0-9]{64}$/);
  const pin = lock.modules.training;
  assert.match(pin.proofHash, /^[a-f0-9]{64}$/);
  const review = [...policyArg, '--lock', '@' + put('lock.json', lock)];
  const fetchInputs = () => viewer(...module('fetch'), ...review, '--out', 'signed');
  assert.deepEqual((await fetchInputs()).verified, ['training']);
  await assert.rejects(fetchInputs(), /exist/i);
  const artifact = 'signed/training.json';
  const original = JSON.parse(readFileSync(artifact, 'utf8'));
  if (process.platform !== 'win32') assert.equal(statSync(artifact).mode & 0o077, 0);
  mkdirSync('host');
  put('host/main.jsbundle', 'globalThis.host=true;');
  const sign = [
    ...module('release'),
    ...review,
    '--input',
    'host',
    '-t',
    '1.0.0',
    '--sequence',
    '1',
    '-k',
    appKey.key,
  ];
  const remote = await builder(...sign, '--dry-run', '--preview');
  const isolatedHome = join(dir, 'signer');
  mkdirSync(isolatedHome);
  const blocked = put(
    'no-network.mjs',
    `
    import net from 'node:net';
    const unavailable=()=>{throw Error('Network disabled for this job')};
    globalThis.fetch=unavailable;
    net.Socket.prototype.connect=unavailable;
  `,
  );
  async function offline(...args) {
    const { stdout } = await exec(
      process.execPath,
      ['--import', blocked, cli, ...sign, ...args, '--json'],
      {
        cwd: dir,
        env: { PATH: process.env.PATH, HOME: isolatedHome, USERPROFILE: isolatedHome },
        timeout: 15000,
      },
    );
    return JSON.parse(stdout);
  }
  const sources = ['--artifacts', 'signed'];
  const dry = await offline(...sources, '--dry-run', '--offline');
  assert(dry.ok && dry.signed && !dry.uploaded);
  assert.equal(dry.packageHash, remote.packageHash);
  await assert.rejects(offline(...sources), /--out or --dry-run/);
  const emit = ['--out', 'ready.zip'];
  const output = await offline(...sources, ...emit, '--expected-hash', dry.packageHash);
  assert.equal(output.packageHash, dry.packageHash);
  const snapshot = readFileSync('ready.zip');
  await assert.rejects(offline(...sources, ...emit), /already exists/);
  assert.deepEqual(readFileSync('ready.zip'), snapshot);
  const untouched = put('untouched', 'preserve');
  symlinkSync(untouched, 'other.zip.json');
  await assert.rejects(offline(...sources, '--out', 'other.zip'), /already exists/);
  assert(!existsSync('other.zip'));
  assert.equal(readFileSync(untouched, 'utf8'), 'preserve');
  const fail = (reason) => assert.rejects(offline(...sources, '--out', 'bad.zip'), reason);
  put(artifact, { ...original, source: Buffer.from('different').toString('base64') });
  await fail(/Corrupt module/);
  put(artifact, { ...original, proof: original.proof + 'X' });
  await fail(/proof differs/);
  put(artifact, original);
  put('policy.json', {
    ...policy,
    modules: { training: { team: 'practice', publicKey: signer('other').publicKey } },
  });
  await fail(/trusted policy/);
  put('policy.json', { ...policy, hostTeam: 'other' });
  await fail(/trusted policy/);
  put('policy.json', {
    ...policy,
    modules: { training: { team: 'other', publicKey: training.publicKey } },
  });
  await fail(/trusted policy/);
  put('policy.json', policy);
  unlinkSync(artifact);
  symlinkSync(put('same.json', original), artifact);
  await fail(/regular artifact file/);
  assert(!existsSync('bad.zip'));
  assert(!existsSync('bad.zip.json'));
  assert.equal((await manage('ls', ...target)).length, 0);
  const info = JSON.parse(readFileSync('ready.zip.json'));
  const scope = JSON.parse(Buffer.from(info.proof.split('.')[1], 'base64url')).ota;
  assert.equal(scope.modulePolicyHash, lock.policyHash);
  const row = await builder('upload', ...target, 'ready.zip', '--expected-hash', dry.packageHash);
  assert.equal(row.approval, 'pending');
  assert.equal(row.composition.policyHash, lock.policyHash);
  assert.deepEqual(row.composition.requiredTeams, ['platform', 'practice']);
  await assert.rejects(builder('upload', ...target, 'ready.zip'), /409|Refresh the approved/);
});
