import semver from 'semver';
import { sha256Hex } from './hash.mjs';
import { parseJson } from './arguments.mjs';
import { check, publicDigest, publicPem } from './checks.mjs';

const map = (value) => value && typeof value === 'object' && !Array.isArray(value);
const version = (value) =>
  typeof value === 'string' && value.length <= 80 && semver.valid(value) === value;

// Match the server's wire format exactly. No object insertion order, locale,
// formatting or line ending from an input JSON document affects this digest.
export function policyHash(policy) {
  const { mode, platform, contract, hostTeam, modules } = policy;
  const owners = Object.keys(modules)
    .sort()
    .map((name) => [name, modules[name].team, modules[name].publicKey]);
  return sha256Hex(
    JSON.stringify(['now-module-policy-v1', mode, platform, contract, hostTeam, owners]),
  );
}

export function nameOf(name) {
  check(
    typeof name === 'string' &&
      /^[a-z][a-z0-9_-]{0,47}$/.test(name) &&
      name !== 'host' &&
      !(name in Object.prototype),
    'Invalid module name',
  );
  return name;
}

function team(name) {
  check(typeof name === 'string' && /^[a-z][a-z0-9_-]{0,62}$/.test(name), 'Invalid team');
  return name;
}

export function policyFrom(flags) {
  const policy = parseJson(flags.policy);
  check(
    ['bundle', 'split'].includes(policy?.mode) &&
      ['ios', 'android'].includes(policy.platform) &&
      map(policy.modules) &&
      Object.keys(policy.modules).length <= 32 &&
      version(policy.contract),
    'Provide local --policy @policy.json',
  );

  const modules = {};
  const teams = new Map();
  for (const name of Object.keys(policy.modules).sort()) {
    const owner = policy.modules[nameOf(name)];
    const id = team(owner?.team);
    const publicKey = publicPem(owner.publicKey).trim();
    check(publicKey.length <= 2000, 'Module verification key exceeds 2000 characters');
    check(
      !teams.has(publicKey) || teams.get(publicKey) === id,
      'Use a distinct signing key for each team and purpose',
    );
    teams.set(publicKey, id);
    modules[name] = { team: id, publicKey };
  }
  return {
    mode: policy.mode,
    platform: policy.platform,
    contract: policy.contract,
    hostTeam: team(policy.hostTeam),
    modules,
  };
}

// A second policy is only a key rollover for the same owners and modules.
// Moving ownership must never silently retain the outgoing team's authority.
function teamPins(policy, previous) {
  const entries = Object.entries(policy.modules);
  if (previous) {
    check(
      previous.mode === 'split' &&
        policy.platform === previous.platform &&
        policy.contract === previous.contract &&
        policy.hostTeam === previous.hostTeam &&
        entries.length === Object.keys(previous.modules).length &&
        entries.every(([name, owner]) => owner.team === previous.modules[name]?.team),
      'Use a previous policy for the same split host, modules and owners',
    );
    const teams = new Map(entries.map(([, owner]) => [owner.publicKey, owner.team]));
    for (const owner of Object.values(previous.modules))
      check(
        !teams.has(owner.publicKey) || teams.get(owner.publicKey) === owner.team,
        'Use a distinct signing key for each team and purpose',
      );
  }
  return Object.fromEntries(
    entries.map(([name, owner]) => {
      const keys = [owner.publicKey];
      if (previous) keys.push(previous.modules[name].publicKey);
      return [name, [...new Set(keys)]];
    }),
  );
}

export function moduleOptions(flags) {
  const contract = flags['module-contract'];
  if (!flags.policy) {
    check(!flags['previous-policy'], 'Use --previous-policy with --policy');
    return contract ? { moduleContract: contract } : {};
  }
  const policy = policyFrom(flags);
  check(
    policy.mode === 'split' && flags.platform === policy.platform,
    'Use the split policy for the chosen platform. Bundle delivery needs no module pins.',
  );
  check(!contract || contract === policy.contract, 'Check the module host contract.');
  const previous = flags['previous-policy'] && policyFrom({ policy: flags['previous-policy'] });
  return { moduleContract: policy.contract, moduleKeys: teamPins(policy, previous) };
}

function checkExtraKeys(keys, limit) {
  if (keys === undefined) return [];
  check(Array.isArray(keys) && keys.length <= limit, 'Invalid verification key list');
  return keys.map(publicDigest);
}

export function verifyProfileKeys(profile, platform, policy, expectedContract) {
  const releases = [
    publicDigest(profile.publicKey),
    ...checkExtraKeys(profile.publicKeys, Infinity),
  ];
  const config = checkExtraKeys(profile.configPublicKeys, 4);
  if (profile.configPublicKey) config.push(publicDigest(profile.configPublicKey));
  check(
    profile.configPublicKeys === undefined || profile.configPublicKey,
    'Require the primary configuration key',
  );
  check(
    new Set(config).size === config.length,
    'Remove duplicate configuration verification keys',
  );
  const split = profile.moduleContract !== undefined;
  if (split)
    check(
      profile.configPublicKey && version(profile.moduleContract),
      'Use an exact --module-contract and --config-public-key',
    );
  if (expectedContract !== undefined)
    check(expectedContract === profile.moduleContract, 'Check the module host contract.');
  if (policy) {
    check(
      policy.platform === platform &&
        split === (policy.mode === 'split') &&
        (!split || policy.contract === profile.moduleContract),
      'Module policy does not match the platform, delivery mode or host contract.',
    );
  }
  if (config.length)
    check(
      !config.some((key) => releases.includes(key)),
      'Use separate release and configuration keys',
    );

  const reserved = new Set([...releases, ...config]);
  const distinct = (id) =>
    check(!reserved.has(id), 'Use separate keys for release, configuration and module signing');
  if (profile.moduleKeys !== undefined) {
    check(
      split && map(profile.moduleKeys) && Object.keys(profile.moduleKeys).length <= 32,
      'Module pins require a split profile with up to 32 modules',
    );
    for (const [name, keys] of Object.entries(profile.moduleKeys)) {
      nameOf(name);
      const pins = checkExtraKeys(keys, 4);
      check(
        pins.length && new Set(pins).size === pins.length,
        'Each module needs one to four distinct public keys',
      );
      pins.forEach(distinct);
      check(
        keys.every((pem) => publicPem(pem).trim() === pem.trim()),
        'Use canonical SPKI keys for module pins. Rerun init with --policy.',
      );
    }
  }
  for (const [name, owner] of Object.entries(policy?.modules ?? {})) {
    distinct(publicDigest(owner.publicKey));
    if (profile.moduleKeys !== undefined)
      check(
        profile.moduleKeys[name]?.some((key) => key.trim() === owner.publicKey),
        'The module policy key is not trusted by the local profile for ' + name,
      );
  }
  return releases;
}
