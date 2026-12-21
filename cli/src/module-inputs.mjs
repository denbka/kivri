import { isUtf8 } from 'node:buffer';
import { verify } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { compileFunction } from 'node:vm';
import semver from 'semver';
import { sha256Hex } from './hash.mjs';
import { containsSecret, check, CheckError } from './checks.mjs';
import { nameOf } from './module-policy.mjs';

export function script(bytes, label) {
  check(
    bytes.length > 0 &&
      bytes.length <= 8 * 1024 * 1024 &&
      isUtf8(bytes) &&
      !bytes.includes(0) &&
      !containsSecret(bytes.toString('utf8')),
    'Expected UTF-8 CommonJS without secrets up to 8 MiB for ' + label,
  );
  // Parse the factory for syntax errors. Never run module code in the signer.
  try {
    compileFunction(bytes.toString('utf8'), ['require', 'module', 'exports']);
  } catch {
    throw new CheckError(
      'Invalid CommonJS module ' + label + '. Try module build for TS or JSX.',
    );
  }
}

export function readArtifact(dir, name) {
  const root = realpathSync(resolve(dir));
  const file = join(root, nameOf(name) + '.json');
  const info = lstatSync(file);
  check(
    info.isFile() && info.nlink === 1 && info.size <= 12 * 1024 * 1024,
    'Expected a regular artifact file up to 12 MiB for ' + name,
  );
  return JSON.parse(readFileSync(file, 'utf8'));
}

function decodeProof(segment) {
  try {
    const value = JSON.parse(Buffer.from(segment, 'base64url'));
    check(value && typeof value === 'object' && !Array.isArray(value), 'Invalid module proof');
    return value;
  } catch {
    throw new CheckError('Invalid module proof');
  }
}

// Validate the payload even for a forwarding job without local verification
// keys. The service always verifies the proof against its own registry.
export function inspectArtifact(item, app, runtime) {
  const name = nameOf(item?.name);
  check(
    typeof item.proof === 'string' &&
      item.proof.length < 8192 &&
      /^[\w-]+\.[\w-]+\.[\w-]+$/.test(item.proof),
    'Invalid module proof',
  );
  const [header, payload, signature] = item.proof.split('.');
  const { contentHash, ota, iat } = decodeProof(payload);
  check(
    decodeProof(header).alg === 'RS256' &&
      ota?.kind === 'now-module-v1' &&
      ota.app === app &&
      ota.runtime === runtime &&
      ota.name === name &&
      ['bundle', 'split'].includes(ota.mode) &&
      ['ios', 'android'].includes(ota.platform) &&
      typeof ota.version === 'string' &&
      ota.version.length <= 80 &&
      semver.valid(ota.version) === ota.version &&
      Number.isSafeInteger(iat) &&
      iat <= Date.now() / 1000 + 300 &&
      item.hash === contentHash &&
      typeof contentHash === 'string' &&
      /^[a-f0-9]{64}$/.test(contentHash),
    'Module does not match the target app, runtime or digest',
  );
  check(
    ota.requires &&
      typeof ota.requires === 'object' &&
      !Array.isArray(ota.requires) &&
      Object.hasOwn(ota.requires, 'host') &&
      Object.keys(ota.requires).length <= 32,
    'Missing module requirements',
  );
  for (const [dep, range] of Object.entries(ota.requires)) {
    if (dep !== 'host') nameOf(dep);
    check(
      dep !== name &&
        typeof range === 'string' &&
        range.length <= 100 &&
        range.trim() &&
        semver.validRange(range),
      'Invalid module dependency',
    );
  }

  let bytes;
  if (ota.mode === 'split') {
    check(
      typeof item.source === 'string' &&
        item.source.length <= 4 * Math.ceil((8 * 1024 * 1024) / 3),
      'Missing or oversized module ' + name,
    );
    bytes = Buffer.from(item.source, 'base64');
    check(
      bytes.toString('base64') === item.source && sha256Hex(bytes) === contentHash,
      'Corrupt module ' + name,
    );
    script(bytes, name);
  } else check(item.source === undefined, 'Bundle mode requires a signed receipt only');
  return { bytes, ota, header, payload, signature };
}

// Only the independently reviewed policy can supply a verification key.
export function verifyArtifact(item, parts, policy) {
  const { header, payload, signature, ota } = parts;
  const key = policy.modules[item.name]?.publicKey;
  check(
    key &&
      ota.mode === policy.mode &&
      ota.platform === policy.platform &&
      semver.satisfies(policy.contract, ota.requires.host) &&
      verify(
        'sha256',
        Buffer.from(header + '.' + payload),
        key,
        Buffer.from(signature, 'base64url'),
      ),
    'Untrusted module proof for ' + item.name,
  );
  return key;
}

export function checkArtifact(item, pin, policy, app, runtime, name) {
  check(
    item?.name === name &&
      typeof item.proof === 'string' &&
      sha256Hex(item.proof) === pin.proofHash,
    'Module proof differs from the reviewed lock for ' + name,
  );
  const parts = inspectArtifact(item, app, runtime);
  const key = verifyArtifact(item, parts, policy);
  const { bytes, ota } = parts;
  check(
    ota.version === pin.version && item.hash === pin.hash,
    'Module does not match the reviewed lock',
  );
  return {
    bytes,
    identity: {
      name,
      version: ota.version,
      hash: item.hash,
      proof: item.proof,
      publicKey: key,
      requires: ota.requires,
    },
  };
}

export function verifyGraph(modules, contract) {
  const byName = new Map(modules.map((m) => [m.name, m]));
  const done = new Set(),
    active = new Set();
  function visit(m) {
    if (done.has(m.name)) return;
    check(!active.has(m.name), 'Circular dependency at ' + m.name);
    active.add(m.name);
    for (const [name, range] of Object.entries(m.requires)) {
      const dep = byName.get(name);
      const version = name === 'host' ? contract : dep?.version;
      check(
        version &&
          typeof range === 'string' &&
          range.length <= 100 &&
          range.trim() &&
          semver.satisfies(version, range),
        m.name + ' requires ' + name + ' ' + range,
      );
      if (dep) visit(dep);
    }
    active.delete(m.name);
    done.add(m.name);
  }
  modules.forEach(visit);
}
