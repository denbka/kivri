import { buildModule } from './module-build.mjs';
import {
  script,
  verifyGraph,
  readArtifact,
  checkArtifact,
  inspectArtifact,
  verifyArtifact,
} from './module-inputs.mjs';
import { isUtf8 } from 'node:buffer';
import { nameOf, policyFrom, policyHash } from './module-policy.mjs';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep, parse } from 'node:path';
import semver from 'semver';
import { api } from './config.mjs';
import { depPath, enc, output, parseJson } from './arguments.mjs';
import { sha256Hex } from './hash.mjs';
import { copyBundleInput, releaseReact } from './release.mjs';
import { selectSigner, signContentHash, signingPath, signingSource } from './signing.mjs';
import { containsSecret, check, CheckError } from './checks.mjs';

function exportJSON(path, body) {
  if (!path) return output(body);
  writeFileSync(resolve(path), JSON.stringify(body, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return output({ path, ok: true });
}

function artifactPath(path, name, version) {
  nameOf(name);
  check(
    typeof version === 'string' && semver.valid(version) === version,
    'Specify an exact version',
  );
  return path + '/artifacts/' + enc(name) + '/' + enc(version);
}

async function submit(path, artifact) {
  const form = new FormData();
  form.set('proof', artifact.proof);
  if (artifact.source)
    form.set('file', new Blob([Buffer.from(artifact.source, 'base64')]), 'module.js');
  return output(
    await api(path + '/artifacts/' + enc(nameOf(artifact.name)), { method: 'POST', form }),
  );
}

async function publish(app, path, name, flags) {
  const policy = policyFrom(flags);
  artifactPath(path, name, flags.version);
  const owner = policy.modules[name];
  const requires = parseJson(flags.requires) ?? { host: policy.contract };
  check(
    owner &&
      requires &&
      typeof requires.host === 'string' &&
      semver.satisfies(policy.contract, requires.host),
    'Verify module ownership and host compatibility',
  );
  for (const [dep, range] of Object.entries(requires)) {
    check(
      (dep === 'host' || (dep !== name && policy.modules[nameOf(dep)])) &&
        typeof range === 'string' &&
        range.length <= 100 &&
        range.trim() &&
        semver.validRange(range),
      'Invalid dependency ' + dep,
    );
  }
  check(flags.file, 'Supply --file with the compiled module or exact source archive');
  const bytes = readFileSync(flags.file);
  const split = policy.mode === 'split';
  if (split) script(bytes, name);
  else
    check(
      bytes.length && !containsSecret(bytes.toString('utf8')),
      'Use a nonempty module without secrets.',
    );
  check(
    Object.keys(requires).length <= 32 && flags.version.length <= 80,
    'Module requirements or version too long',
  );
  const signer = await selectSigner(flags);
  check(
    signer && signer.publicKey.export({ type: 'spki', format: 'pem' }).trim() === owner.publicKey,
    'Use the configured team signing key',
  );
  const hash = sha256Hex(bytes);
  const proof = await signContentHash(hash, signer, {
    kind: 'now-module-v1',
    app,
    platform: policy.platform,
    mode: policy.mode,
    runtime: flags.runtime,
    name,
    version: flags.version,
    requires,
  });
  check(proof.length < 8192, 'Module proof exceeds the supported size');
  const artifact = { name, hash, proof, source: split ? bytes.toString('base64') : undefined };
  return flags.out ? exportJSON(flags.out, artifact) : submit(path, artifact);
}

async function plan(app, dep, path, status, flags) {
  const sources = status.current?.modules ?? [];
  const versions = Object.fromEntries(sources.map((m) => [m.name, m.version]));
  const edits = parseJson(flags.set) ?? {};
  check(
    typeof edits === 'object' && !Array.isArray(edits),
    'Supply a map of module names and exact versions',
  );
  if (flags.label) {
    const history = await api(depPath(app, dep) + '/history');
    const previous = history.find(
      (r) =>
        r.runtime === flags.runtime &&
        r.label === flags.label &&
        r.composition &&
        r.approval === 'approved',
    );
    check(previous, 'Choose a previously approved composition for this runtime');
    const name = nameOf(flags.name);
    edits[name] = previous.composition.modules.find((m) => m.name === name)?.version ?? null;
  }
  for (const [name, version] of Object.entries(edits)) {
    nameOf(name);
    if (version === null) delete versions[name];
    else versions[name] = version;
  }
  const lock = await api(path + '/plan', {
    method: 'POST',
    json: { base: status.head, policyRevision: status.revision, versions },
  });
  const names = Object.keys(versions);
  check(
    lock.app === app &&
      lock.deployment === dep &&
      lock.runtime === status.runtime &&
      lock.base === status.head &&
      lock.policyRevision === status.revision &&
      lock.policyHash === policyHash(status.config) &&
      Object.keys(lock.modules).length === names.length &&
      names.every(
        (name) =>
          versions[name] === lock.modules[name]?.version &&
          /^[a-f0-9]{64}$/.test(lock.modules[name].hash) &&
          /^[a-f0-9]{64}$/.test(lock.modules[name].proofHash),
      ),
    'Unexpected version lock. Check the registry and retry.',
  );
  return exportJSON(flags.out, lock);
}

async function reviewedLock(app, dep, path, policy, flags) {
  const lock = parseJson(flags.lock);
  check(
    lock?.app === app &&
      lock.deployment === dep &&
      lock.runtime === flags.runtime &&
      Number.isSafeInteger(lock.base) &&
      lock.base >= 0 &&
      Number.isSafeInteger(lock.policyRevision) &&
      lock.policyRevision >= 1 &&
      lock.modules &&
      !Array.isArray(lock.modules) &&
      typeof lock.modules === 'object' &&
      Object.keys(lock.modules).length <= 32,
    'Supply a reviewed --lock for this app, deployment and runtime',
  );
  check(
    lock.policyHash === policyHash(policy),
    'The reviewed lock does not match the trusted policy',
  );
  check(
    !flags.platform || flags.platform === policy.platform,
    'The platform must match the policy',
  );
  for (const [name, pin] of Object.entries(lock.modules)) {
    check(
      policy.modules[nameOf(name)] &&
        typeof pin?.version === 'string' &&
        pin.version.length <= 80 &&
        semver.valid(pin.version) === pin.version &&
        /^[a-f0-9]{64}$/.test(pin.hash) &&
        /^[a-f0-9]{64}$/.test(pin.proofHash),
      'Invalid reviewed lock entry for ' + name,
    );
  }
  if (!flags.artifacts) {
    const status = await api(path);
    check(
      status.revision === lock.policyRevision && status.head === lock.base && !status.pending,
      'The approved base or policy changed, or another review is pending',
    );
    check(
      policyHash(status.config) === lock.policyHash,
      'Check the trusted policy against the configured runtime',
    );
  }
  return lock;
}

async function materialize(lock, path, policy, flags, save) {
  const items = [];
  for (const name of Object.keys(lock.modules).sort()) {
    const requested = lock.modules[name];
    const item = flags.artifacts
      ? readArtifact(flags.artifacts, name)
      : await api(artifactPath(path, name, requested.version));
    const { bytes, identity } = checkArtifact(
      item,
      requested,
      policy,
      lock.app,
      lock.runtime,
      name,
    );
    save(identity, bytes);
    items.push(identity);
  }
  verifyGraph(items, policy.contract);
  return items;
}

async function fetchModules(app, dep, path, flags) {
  check(
    flags.out && !flags.artifacts,
    'Specify --out with a new directory for the signed artifacts',
  );
  const policy = policyFrom(flags);
  const lock = await reviewedLock(app, dep, path, policy, flags);
  const dir = resolve(flags.out);
  mkdirSync(dir, { mode: 0o700 });
  try {
    const items = await materialize(lock, path, policy, flags, ({ name, hash, proof }, bytes) => {
      check(proof.length < 8192, 'Module proof exceeds the supported size');
      const artifact = { name, hash, proof, source: bytes?.toString('base64') };
      writeFileSync(join(dir, name + '.json'), JSON.stringify(artifact), {
        flag: 'wx',
        mode: 0o600,
      });
    });
    return output({ ok: true, path: dir, verified: items.map((item) => item.name) });
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

async function compose(app, dep, path, flags) {
  check(flags.input, 'Supply --input with the prebuilt host directory');
  if (flags.artifacts)
    check(flags.out || flags['dry-run'], 'Use --out or --dry-run when signing local artifacts');
  const policy = policyFrom(flags);
  const lock = await reviewedLock(app, dep, path, policy, flags);
  const sources = parseJson(flags.sources) ?? {};
  if (policy.mode === 'bundle')
    check(
      sources &&
        typeof sources === 'object' &&
        !Array.isArray(sources) &&
        JSON.stringify(Object.keys(sources).sort()) ===
          JSON.stringify(Object.keys(lock.modules).sort()),
      'Use --sources @paths.json to bind one source input per bundled module',
    );
  const dir = mkdtempSync(join(tmpdir(), 'now-modules-'));
  try {
    const input = realpathSync(resolve(flags.input));
    const { file: key } = signingSource(flags);
    const work = realpathSync(dir);
    check(
      !input.startsWith(work + sep) &&
        !work.startsWith(input + sep) &&
        input !== parse(input).root,
      'Use a dedicated build directory',
    );
    if (flags.artifacts) {
      const artifacts = realpathSync(resolve(flags.artifacts));
      check(
        artifacts !== input && !artifacts.startsWith(input + sep),
        'Keep artifacts outside the host directory',
      );
    }
    copyBundleInput(input, dir, signingPath(key));
    for (const reserved of ['modules', 'now.launch.js', 'now.modules.json'])
      check(!existsSync(join(dir, reserved)), 'Remove reserved module paths from the host input');
    let length = 0;
    if (policy.mode === 'split') {
      const host = readFileSync(
        join(dir, policy.platform === 'ios' ? 'main.jsbundle' : 'index.android.bundle'),
      );
      check(
        host.length > 0 && isUtf8(host) && !host.includes(0) && host.length <= 32 * 1024 * 1024,
        'Split release requires plain Metro JavaScript',
      );
      length = host.length;
      mkdirSync(join(dir, 'modules'));
    }
    const modules = await materialize(lock, path, policy, flags, ({ name, hash }, bytes) => {
      if (bytes) {
        length += bytes.length;
        check(
          length <= 48 * 1024 * 1024 - 128 * 1024,
          'Combined source exceeds the launch size limit',
        );
        writeFileSync(join(dir, 'modules', name + '.js'), bytes, { flag: 'wx', mode: 0o600 });
      } else
        check(
          typeof sources[name] === 'string' &&
            sha256Hex(readFileSync(resolve(sources[name]))) === hash,
          'Local build input differs from the signed source for ' + name,
        );
    });
    const graph = {
      format: 'now-composition',
      mode: policy.mode,
      contract: policy.contract,
      base: lock.base,
      policyRevision: lock.policyRevision,
      modules: modules.map(({ requires, ...identity }) => identity),
    };
    const encoded = JSON.stringify(graph);
    check(Buffer.byteLength(encoded) <= 512 * 1024, 'Module graph exceeds 512 KiB');
    writeFileSync(join(dir, 'now.modules.json'), encoded, { flag: 'wx', mode: 0o600 });
    return await releaseReact(
      [app, dep],
      { ...flags, input: dir, platform: policy.platform },
      { modulePolicy: policy },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function moduleCommand([action, app, dep, name], flags) {
  if (action === 'build') return buildModule(flags);
  const root = depPath(app, dep) + '/modules';
  if (action === 'ls') return output(await api(root));
  check(
    typeof flags.runtime === 'string' && /^[\w-][\w.-]{0,99}$/.test(flags.runtime),
    'Provide --runtime',
  );
  const path = root + '/' + enc(flags.runtime);
  if (action === 'status')
    return output(await api(path + (flags.before ? '?before=' + enc(flags.before) : '')));
  if (action === 'policy') {
    check(
      flags.revision !== undefined,
      'Pass --revision 0 to start or the current revision to edit',
    );
    return output(
      await api(path, {
        method: 'PUT',
        json: { revision: Number(flags.revision), config: policyFrom(flags) },
      }),
    );
  }
  if (action === 'publish') return publish(app, path, name, flags);
  if (action === 'upload') {
    const artifact = parseJson(flags.artifact);
    const parts = inspectArtifact(artifact, app, flags.runtime);
    if (flags.policy) verifyArtifact(artifact, parts, policyFrom(flags));
    return submit(path, artifact);
  }
  if (action === 'plan') return plan(app, dep, path, await api(path), flags);
  if (action === 'fetch') return fetchModules(app, dep, path, flags);
  if (action === 'release') return compose(app, dep, path, flags);
  if (['approve', 'reject'].includes(action) && name && flags.team && flags.revision)
    return output(
      await api(path + '/review/' + enc(name), {
        method: 'POST',
        json: { team: flags.team, revision: Number(flags.revision), decision: action },
      }),
    );
  throw new CheckError(
    'Use module ls, status, policy, publish, upload, plan, fetch, release, approve or reject',
  );
}
