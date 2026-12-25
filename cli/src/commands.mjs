import { createInterface } from 'node:readline/promises';
import { rollbackSource } from './rollback-proof.mjs';
import {
  lstatSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { check, CheckError, keyDigest, publicDigest, releaseLabel } from './checks.mjs';
import { keyDirectory } from './local-files.mjs';
import { linkedSigner } from './links.mjs';
import { appPlatform, releasePins, releaseProfiles } from './profiles.mjs';
import { join, resolve } from 'node:path';
import {
  bool,
  enc,
  terminalLine,
  depPath,
  makeScope,
  parseJson,
  percent,
  showReview,
} from './arguments.mjs';
import {
  api,
  publicFetch,
  saveConfig,
  withLocalAuth,
  promptKey,
  configPath,
  resolveAuth,
  endpoint,
} from './config.mjs';
import { generateSigningKeys, selectSigner, signContentHash } from './signing.mjs';

function table(rows, columns) {
  if (rows.length === 0) {
    console.log('(none)');
    return;
  }
  const widths = columns.map((c) =>
    Math.max(c.length, ...rows.map((r) => String(r[c] ?? '').length)),
  );
  const line = (cells) => cells.map((c, i) => String(c).padEnd(widths[i])).join('  ');
  console.log(line(columns));
  console.log(line(widths.map((w) => '-'.repeat(w))));
  for (const r of rows) console.log(line(columns.map((c) => r[c] ?? '')));
}

// ---- auth ------------------------------------------------------------

export async function login(pos, flags) {
  if (pos.length || !flags.server || Object.hasOwn(flags, 'key'))
    throw new CheckError(
      'Use kivri login --server <url> with a hidden prompt or --key-stdin. Never pass a key in arguments.',
    );
  const server = endpoint(flags.server);
  const stdin = flags['key-stdin'];
  if (stdin && process.stdin.isTTY)
    throw new CheckError('Pipe an access key from your secret manager to --key-stdin');

  const key = stdin ? readFileSync(0, 'utf8').replace(/\r?\n$/, '') : await promptKey(server);
  const me = await withLocalAuth(server, key, undefined, () => api('management/me'));
  check(
    typeof me?.id === 'string' && typeof me?.role === 'string',
    'Invalid management identity',
  );
  const path = saveConfig({ server });
  console.log(
    `Verified. Saved only the server URL in ${path}. Commands prompt for a key or use the environment pair.`,
  );
  return { ok: true, server };
}

export async function whoami() {
  const actor = await api('management/me');
  const cliVersion = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  ).version;
  const serverVersion =
    typeof actor.serverVersion === 'string' &&
    /^\d+\.\d+\.\d+(?:-rc\.\d+)?$/.test(actor.serverVersion)
      ? actor.serverVersion
      : null;
  const matchingVersion = serverVersion === cliVersion;
  console.log(actor.name, actor.role, actor.id);
  console.log('Kivri CLI ' + cliVersion + ' · server ' + (serverVersion ?? 'unknown'));
  if (!matchingVersion)
    console.log('Use matching Kivri CLI, Console and server builds before changing a release.');
  const { server } = resolveAuth();
  console.log(`config    ${configPath()}`);
  console.log(`server    ${server}`);
  const health = await publicFetch('health');
  console.log('health   ', health.status, JSON.stringify(health.body));
  return { ...actor, serverVersion, cliVersion, matchingVersion };
}

// ---- apps ----------------------------------------------------------

export async function appCmd(pos, flags) {
  const [sub, name] = pos;
  if (sub === 'add') {
    if (!name) throw new Error('usage: kivri app add <name>');
    const app = await api('management/apps', { method: 'POST', json: { name } });
    console.log(`created app "${app.name}"`);
  } else if (sub === 'ls' || sub === 'list' || !sub) {
    const apps = await api('management/apps');
    table(
      apps.map((a) => ({
        app: a.name,
        deployments: (a.deployments || []).map((d) => d.name).join(', '),
        signing: a.signingEnabled ? 'required' : '',
      })),
      ['app', 'deployments', 'signing'],
    );
  } else if (sub === 'rm' || sub === 'remove') {
    if (!name) throw new Error('usage: kivri app rm <name>');
    await api(`management/apps/${enc(name)}`, { method: 'DELETE' });
    console.log(`removed app "${name}"`);
  } else if (sub === 'signing') {
    if (!name) {
      throw new Error('usage: kivri app signing <name> [--public-key public.pem | --remove]');
    }
    const path = `management/apps/${enc(name)}/signing`;
    let s;
    if (flags['public-key']) {
      const publicKey = readFileSync(resolve(String(flags['public-key'])), 'utf8');
      if (
        !/^-----BEGIN (RSA )?PUBLIC KEY-----/.test(publicKey.trim()) ||
        publicKey.includes('PRIVATE KEY')
      )
        throw new Error('Expected only a public PEM');
      s = await api(path, {
        method: 'PUT',
        json: { publicKey, keepPrevious: bool(flags['keep-previous']) },
      });
    } else if (flags['retire-previous'] === true) {
      s = await api(path + '/previous', { method: 'DELETE' });
    } else if (flags.remove) {
      s = await api(path, { method: 'DELETE' });
    } else {
      s = await api(path);
    }
    console.log(
      s.enabled
        ? `signing REQUIRED for "${name}" — key ${s.keyId}`
        : `signing not enforced for "${name}"`,
    );
  } else {
    throw new Error(`unknown "app" subcommand: ${sub}`);
  }
}

// ---- deployments -------------------------------------------------

export async function deploymentCmd(pos) {
  const [sub, appName, depName] = pos;
  if (sub === 'add') {
    if (!appName || !depName) {
      throw new Error('usage: kivri deployment add <app> <name>');
    }
    const dep = await api(`management/apps/${enc(appName)}/deployments`, {
      method: 'POST',
      json: { name: depName },
    });
    console.log(`created deployment "${dep.name}"`);
    console.log(`deployment key: ${dep.key}`);
  } else if (sub === 'ls' || sub === 'list') {
    if (!appName) throw new Error('usage: kivri deployment ls <app>');
    const deps = await api(`management/apps/${enc(appName)}/deployments`);
    table(
      deps.map((d) => ({ deployment: d.name, key: d.key })),
      ['deployment', 'key'],
    );
  } else if (sub === 'rm' || sub === 'remove') {
    if (!appName || !depName) throw new Error('usage: kivri deployment rm <app> <name>');
    await api(`management/apps/${enc(appName)}/deployments/${enc(depName)}`, {
      method: 'DELETE',
    });
    console.log(`removed deployment "${depName}"`);
  } else if (sub === 'rotate-key') {
    if (!appName || !depName) {
      throw new Error('usage: kivri deployment rotate-key <app> <name>');
    }
    const dep = await api(
      `management/apps/${enc(appName)}/deployments/${enc(depName)}/rotate-key`,
      { method: 'POST' },
    );
    console.log(`new deployment key: ${dep.key}`);
  } else {
    throw new Error(`unknown "deployment" subcommand: ${sub}`);
  }
}

// ---- signing keys ------------------------------------------------

export async function keygen([app], flags) {
  check(!app || !flags.out, 'Choose keygen <app> for automatic signing or keygen --out DIR.');
  const bits = Number(flags.bits ?? 4096);
  check([2048, 3072, 4096].includes(bits), 'Choose --bits 2048, 3072 or 4096.');

  const dir = flags.out ? resolve(flags.out) : keyDirectory(app, true);
  if (flags.out) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const { signingKeyId, publicKeyPath } = writeKeyPair(dir, bits, flags.force);
  console.log(
    'Created RSA-' +
      bits +
      ' signing key ' +
      signingKeyId +
      '. Keep the private PEM outside the app.',
  );
  console.log('Public key: ' + publicKeyPath);
  if (app)
    console.log(
      'Use this public key for app signing. init and push can find the pair by app name.',
    );
  else console.log('Use link <project> -k <private-file> to remember the signer after init.');
  return { signingKeyId, publicKeyPath };
}

export function writeKeyPair(dir, bits, force = false) {
  const privateKeyPath = join(dir, 'codepush-private.pem');
  const publicKeyPath = join(dir, 'codepush-public.pem');
  for (const path of [privateKeyPath, publicKeyPath]) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    check(!stat || stat.isFile(), 'Use a directory without linked or special key files.');
    check(
      !stat || force,
      'Key pair already exists. Choose a new location or pass --force to replace it.',
    );
  }

  const { publicPem, privatePem } = generateSigningKeys(bits);
  const signingKeyId = publicDigest(publicPem).slice(0, 16);
  // Stage both files before replacing either. Never follow a preexisting symlink.
  const stage = mkdtempSync(join(dir, '.keygen-'));
  try {
    const secret = join(stage, 'private.pem');
    const visible = join(stage, 'public.pem');
    writeFileSync(secret, privatePem, { flag: 'wx', mode: 0o600 });
    writeFileSync(visible, publicPem, { flag: 'wx', mode: 0o600 });
    const install = force ? renameSync : linkSync;
    install(secret, privateKeyPath);
    try {
      install(visible, publicKeyPath);
    } catch (error) {
      if (!force) rmSync(privateKeyPath, { force: true });
      throw error;
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  return { signingKeyId, publicKeyPath };
}

// ---- promote / rollback / patch --------------------------------

export async function promote(pos, flags) {
  const [appName, src, dest] = pos;
  if (!appName || !src || !dest) {
    throw new Error('usage: kivri promote <app> <source> <target>');
  }
  const body = {};
  if (flags['expected-hash']) body.expectedHash = flags['expected-hash'];
  if (flags['expected-label']) body.expectedLabel = flags['expected-label'];
  if (flags['target-binary-version']) body.appVersion = String(flags['target-binary-version']);
  if (flags.description !== undefined) body.description = String(flags.description);
  if (flags.mandatory !== undefined) body.isMandatory = bool(flags.mandatory);
  if (flags.disabled !== undefined) body.isDisabled = bool(flags.disabled);
  if (flags.audience) body.audience = parseJson(flags.audience);
  if (flags.rollout != null) body.rollout = percent(flags.rollout);

  const rel = await api(
    `management/apps/${enc(appName)}/deployments/${enc(src)}/promote/${enc(dest)}`,
    { method: 'POST', json: body },
  );
  console.log(`promoted ${src} → ${dest} as ${rel.label} (from ${rel.originalLabel})`);
  showReview(rel);
}

async function confirmRollback(app, dep, current, target) {
  check(process.stdin.isTTY && process.stdout.isTTY, 'Interactive rollback needs a terminal.');
  console.log(
    terminalLine(
      app + ' / ' + dep + ' · ' + current.label + ' → new mandatory release from ' + target.label,
    ),
  );
  console.log(terminalLine('100% · ' + target.runtime + ' · ' + target.packageHash));
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const question =
      target.rollbackData?.state === 'compatible'
        ? 'Saved data formats match. Sign and submit this rollback? [y/N] '
        : 'Have you tested the earlier code with recent saved data and want to sign this rollback? [y/N] ';
    const answer = await prompt.question(question);
    check(/^y(es)?$/i.test(answer.trim()), 'Cancelled. No release created.');
  } finally {
    prompt.close();
  }
}

export async function rollback(pos, flags) {
  const [appName, depName] = pos;
  if (!appName || !depName) {
    throw new Error('usage: kivri rollback <app> <deployment> [--target vN]');
  }
  const path = depPath(appName, depName);
  const releases = await api(path + '/history');
  const expectedLabel = flags['expected-label'];
  check(
    expectedLabel === undefined || releases[0]?.label === expectedLabel,
    'Latest release changed. Refresh Console and check the rollback target.',
  );
  const target = flags.target
    ? releases.find((r) => r.label === flags.target)
    : releases
        .slice(1)
        .find(
          (r) =>
            !r.isDisabled &&
            [undefined, 'none', 'approved'].includes(r.approval) &&
            r.runtime === releases[0].runtime &&
            r.appVersion === releases[0].appVersion &&
            r.packageHash !== releases[0].packageHash,
        );
  if (!target) throw new Error('No matching rollback target');
  if (flags.interactive) {
    check(
      !flags.out &&
        target.runtime &&
        target !== releases[0] &&
        expectedLabel &&
        flags['expected-hash'],
      'Interactive rollback needs a signed earlier release, --expected-label and --expected-hash. Omit --out.',
    );
  }
  if (flags['expected-hash'] !== undefined && flags['expected-hash'] !== target.packageHash)
    throw new Error('Rollback source mismatch');
  if (
    !target.runtime &&
    (flags.out ||
      flags['source-public-key'] ||
      flags['private-key-path'] ||
      flags['kms-key-id'] ||
      flags['ttl-hours'] ||
      flags.platform ||
      flags['project-dir'] ||
      flags.sequence)
  )
    throw new Error('A signed rollback requires a runtime. Choose a signed target.');

  let proof;
  if (target.runtime) {
    check(
      target !== releases[0] &&
        releaseLabel.test(target.label) &&
        releaseLabel.test(releases[0]?.label) &&
        Number.isSafeInteger(releases[0].revision) &&
        Number.isSafeInteger(target.revision),
      'Use an earlier signed label and current release history to review a rollback.',
    );
    const data = target.rollbackData?.state ?? 'manual';
    check(
      data !== 'incompatible',
      'Earlier code cannot read saved data. Pause delivery and publish a corrective release.',
    );
    check(
      data === 'compatible' || data === 'manual',
      'Check saved data compatibility in Console.',
    );
    check(
      data === 'compatible' || flags.interactive || flags['data-compatible'],
      'Check that earlier code reads recent saved data. Only then pass --data-compatible or use --interactive.',
    );
    const root = resolve(flags['project-dir'] ?? '.');
    const profiles = releaseProfiles(root);
    const platform = appPlatform(profiles, appName, depName, flags.platform);
    check(!profiles || platform, 'Check the rollback target against the local profile.');
    flags = linkedSigner(root, platform, profiles?.[platform], flags);
    const signer = await selectSigner(flags);
    if (!signer) throw new Error('Sign the rollback with -k or --kms-key-id');
    const previous = flags['source-public-key'];
    if (previous && !flags['expected-hash'])
      throw new CheckError('Provide --expected-hash when changing signing keys');
    const { source: ota, last } = rollbackSource({
      history: releases,
      target,
      app: appName,
      deployment: depName,
      platform,
      signer,
      profile: profiles?.[platform],
      previous,
    });
    const scope = makeScope(appName, depName, ota.platform, ota.appVersion, {
      ...flags,
      runtime: ota.runtime,
      'allow-deployments': '',
    });
    check(scope.sequence > last, 'Choose a sequence above the latest release for this runtime.');
    scope.rollback = {
      current: releases[0].label,
      revision: releases[0].revision,
      source: target.label,
      sourceRevision: target.revision,
      data,
    };
    if (ota.sourceMapHash !== undefined) scope.sourceMapHash = ota.sourceMapHash;
    if (ota.data !== undefined) scope.data = ota.data;
    // The verified source and the rollback authorize the same target bytes.
    // Preserve its signed patch choices only within the same signing key.
    // An explicit previous key authorizes the reviewed content hash alone.
    if (!previous && Array.isArray(ota.bsdiff) && ota.bsdiff.length <= 4)
      scope.bsdiff = ota.bsdiff;
    const pins = releasePins(profiles, scope);
    check(
      !pins || pins.includes(keyDigest(signer.publicKey)),
      'The rollback key is not trusted by the local profile.',
    );
    if (flags.interactive) await confirmRollback(appName, depName, releases[0], target);
    proof = await signContentHash(target.packageHash, signer, scope);
    if (flags.out) {
      console.log('Signed ' + resolve(flags.out));
      writeFileSync(resolve(flags.out), proof, { flag: 'wx', mode: 0o600 });
      return { path: flags.out, targetLabel: target.label };
    }
  }
  const rel = await api(path + '/rollback', {
    method: 'POST',
    json: { targetLabel: target.label, expectedLabel, proof },
  });
  console.log(`created rollback ${rel.label} for ${depName} from ${rel.originalLabel}`);
  showReview(rel);
}

export async function patch(pos, flags) {
  const [appName, depName, label] = pos;
  if (!appName || !depName || !label) {
    throw new Error(
      'usage: kivri patch <app> <deployment> <label> ' +
        '[--disabled|--enabled] [--mandatory|--optional] [--rollout N] [--description "..."]',
    );
  }
  const body = {};
  if (bool(flags.disabled)) body.isDisabled = true;
  if (bool(flags.enabled)) body.isDisabled = false;
  if (bool(flags.mandatory)) body.isMandatory = true;
  if (bool(flags.optional)) body.isMandatory = false;
  if (flags.audience) body.audience = parseJson(flags.audience);
  if (flags.rollout != null) body.rollout = percent(flags.rollout);
  if (flags.description !== undefined) body.description = String(flags.description);
  if (Object.keys(body).length === 0) throw new Error('nothing to patch');

  if (flags.revision !== undefined) body.revision = Number(flags.revision);
  const rel = await api(
    `management/apps/${enc(appName)}/deployments/${enc(depName)}/release/${enc(label)}`,
    { method: 'PATCH', json: body },
  );
  showReview(rel);
  console.log(
    `patched ${rel.label}: disabled=${rel.isDisabled} mandatory=${rel.isMandatory} rollout=${rel.rollout ?? 100}`,
  );
}

// ---- read-only listings ------------------------------------------

export async function ls(pos) {
  const [appName, depName] = pos;
  if (!appName || !depName) {
    throw new Error('usage: kivri ls <app> <deployment>');
  }
  const history = await api(
    `management/apps/${enc(appName)}/deployments/${enc(depName)}/history`,
  );
  table(
    history.map((r) => ({
      label: r.label,
      appVersion: r.appVersion,
      approval: r.approval,
      revision: r.revision,
      mandatory: r.isMandatory ? 'yes' : '',
      disabled: r.isDisabled ? 'yes' : '',
      rollout: r.rollout ?? 100,
      runtime: r.runtime || 'legacy',
      method: r.releaseMethod,
      signed: r.signed ? 'yes' : '',
      hash: String(r.packageHash).slice(0, 12),
      released: new Date(r.releasedAt).toISOString(),
    })),
    [
      'label',
      'appVersion',
      'runtime',
      'approval',
      'revision',
      'mandatory',
      'disabled',
      'rollout',
      'method',
      'signed',
      'hash',
      'released',
    ],
  );
}

export async function metrics(pos) {
  const [appName, depName] = pos;
  if (!appName || !depName) {
    throw new Error('usage: kivri metrics <app> <deployment>');
  }
  const m = await api(`management/apps/${enc(appName)}/deployments/${enc(depName)}/metrics`);
  console.log(JSON.stringify(m, null, 2));
}
