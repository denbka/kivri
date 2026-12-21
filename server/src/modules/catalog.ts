import { sha256Hex } from '../packages/hash.util';
import { BadRequestException } from '@nestjs/common';
import { ModuleArtifact } from '@prisma/client';
import { valid, validRange, satisfies } from 'semver';
import { teamName } from '../common/scope';
import { ensure, object } from '../device/rules';
import {
  keyFingerprint,
  normalizePublicKeyPem,
  parsePublicKey,
  verifyJwtRs256,
} from '../packages/signing.util';

export type Config = {
  platform: 'ios' | 'android';
  mode: 'bundle' | 'split';
  contract: string;
  hostTeam: string;
  modules: Record<string, { team: string; publicKey: string }>;
};

// Match the CLI's wire format exactly. No object insertion order, locale,
// formatting or line ending from an input JSON document affects this digest.
export function policyHash(policy: Config) {
  const { mode, platform, contract, hostTeam, modules } = policy;
  const owners = Object.keys(modules)
    .sort()
    .map((name) => [name, modules[name].team, modules[name].publicKey]);
  return sha256Hex(
    JSON.stringify(['now-module-policy-v1', mode, platform, contract, hostTeam, owners]),
  );
}

export type ModuleSpec = {
  name: string;
  version: string;
  requires: Record<string, string>;
  hash: string;
  publicKey: string;
  proof: string;
};

export const graphName = 'CodePush/now.modules.json';
export const maxModuleSize = 8 * 1024 * 1024;
export const artifactName = (name: string) => 'CodePush/modules/' + name + '.js';
export const sha = (hash: unknown) => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash);

export function runtimeId(id: string) {
  ensure(typeof id === 'string' && /^[\w-][\w.-]{0,99}$/.test(id), 'Invalid runtime');
  return id;
}

function identifier(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    /^[a-z][a-z0-9_-]{0,47}$/.test(name) &&
    name !== 'host' &&
    !(name in Object.prototype)
  );
}

function version(value: unknown) {
  return typeof value === 'string' && value.length <= 80 && valid(value) === value;
}

export function config(value: unknown, forbiddenKeys: (string | null)[]): Config {
  ensure(
    object(value) &&
      ['ios', 'android'].includes(value.platform) &&
      ['bundle', 'split'].includes(value.mode) &&
      version(value.contract) &&
      teamName(value.hostTeam) &&
      object(value.modules) &&
      Object.keys(value.modules).length <= 32,
    'Expected platform, mode, exact host contract, hostTeam and up to 32 modules',
  );
  const modules: Config['modules'] = {};
  const teams = new Map<string, string>();
  for (const [name, owner] of Object.entries(value.modules)) {
    ensure(
      identifier(name) &&
        object(owner) &&
        teamName(owner.team) &&
        typeof owner.publicKey === 'string' &&
        owner.publicKey.length <= 2000,
      'Invalid module owner or signing key',
    );
    try {
      const key = parsePublicKey(owner.publicKey);
      const id = keyFingerprint(key);
      ensure(
        !forbiddenKeys.includes(id) && (!teams.has(id) || teams.get(id) === owner.team),
        'Use a distinct signing key for each team and purpose',
      );
      teams.set(id, owner.team);
      modules[name] = { team: owner.team, publicKey: normalizePublicKeyPem(key) };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException('Expected an RSA public key for ' + name);
    }
  }
  return {
    platform: value.platform,
    mode: value.mode,
    contract: value.contract,
    hostTeam: value.hostTeam,
    modules,
  };
}

export function verifyArtifact(
  policy: Config,
  app: string,
  runtime: string,
  name: string,
  proof: unknown,
): ModuleSpec {
  ensure(
    identifier(name) && Object.prototype.hasOwnProperty.call(policy.modules, name),
    'Module is not registered',
  );
  ensure(
    typeof proof === 'string' && proof.length < 8192 && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(proof),
    'Invalid module signature',
  );
  const { publicKey } = policy.modules[name];
  let claims: any;
  try {
    claims = verifyJwtRs256(proof, parsePublicKey(publicKey));
  } catch {
    throw new BadRequestException('Module signature rejected for ' + name);
  }
  const spec = claims?.ota;
  ensure(
    object(spec) &&
      spec.kind === 'now-module-v1' &&
      spec.app === app &&
      spec.platform === policy.platform &&
      spec.runtime === runtime &&
      spec.mode === policy.mode &&
      spec.name === name &&
      version(spec.version) &&
      object(spec.requires) &&
      Object.keys(spec.requires).length <= 32 &&
      Object.prototype.hasOwnProperty.call(spec.requires, 'host') &&
      sha(claims.contentHash) &&
      Number.isSafeInteger(claims.iat) &&
      claims.iat <= Date.now() / 1000 + 300,
    'Module scope, version or hash mismatch',
  );
  for (const [dep, range] of Object.entries(spec.requires)) {
    ensure(
      (dep === 'host' ||
        (identifier(dep) &&
          dep !== name &&
          Object.prototype.hasOwnProperty.call(policy.modules, dep))) &&
        typeof range === 'string' &&
        range.trim() &&
        range.length <= 100 &&
        validRange(range),
      'Invalid dependency for ' + name,
    );
  }
  ensure(
    satisfies(policy.contract, spec.requires.host),
    'Incompatible host contract for ' + name,
  );
  return {
    name,
    version: spec.version,
    requires: spec.requires,
    hash: claims.contentHash,
    publicKey,
    proof,
  };
}

// Only accept complete acyclic sets. A component cannot silently bind to a different
// installed version or load an undeclared package from another team.
export function dependencies(items: ModuleSpec[]) {
  const versions = new Map(items.map((item) => [item.name, item]));
  const done = new Set<string>();
  const visiting = new Set<string>();
  function visit(item: ModuleSpec) {
    if (done.has(item.name)) return;
    ensure(!visiting.has(item.name), 'Circular dependency at ' + item.name);
    visiting.add(item.name);
    for (const [name, range] of Object.entries(item.requires)) {
      if (name === 'host') continue;
      const target = versions.get(name);
      ensure(
        target && satisfies(target.version, range),
        item.name + ' requires ' + name + ' ' + range,
      );
      visit(target);
    }
    visiting.delete(item.name);
    done.add(item.name);
  }
  items.forEach(visit);
}

export function artifactView({ trackId, blobId, ...row }: ModuleArtifact) {
  const claims = JSON.parse(Buffer.from(row.proof.split('.')[1], 'base64url').toString());
  return { ...row, requires: claims.ota.requires };
}
