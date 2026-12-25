import { randomUUID, verify } from 'node:crypto';
import { join } from 'node:path';
import { check, CheckError, publicDigest } from '../checks.mjs';
import { inspectProject } from '../doctor.mjs';
import { checkProfile, platforms, releaseProfiles } from '../profiles.mjs';
import { verifyProfileKeys } from '../module-policy.mjs';
import { localKey } from '../signing.mjs';
import { privatePath } from '../local-files.mjs';
import { initFlags } from './mobile.mjs';
import { planApp } from './plan.mjs';
import { requireRunning } from './service.mjs';
import { readSecret, url } from './state.mjs';

async function request(server, path, options = {}, allowDenied = false) {
  try {
    const res = await fetch(server + path, {
      ...options,
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) return path === '/' ? await res.text() : await res.json();
    if (allowDenied && res.status === 401) {
      await res.body?.cancel();
      return null;
    }
  } catch {}
  throw new CheckError(
    'Connection check failed for ' + path + '. Check the device URL, server and keys.',
  );
}

// Probe only the settings route. No release, download, trial or ready event.
export async function signedConfig(profile, platform) {
  const query = {
    deploymentKey: profile.deploymentKey,
    clientUniqueId: 'kivri-init',
    appVersion: profile.appVersion,
    platform,
    runtime: profile.runtime,
    nonce: randomUUID(),
    settingsOnly: true,
    sequence: 0,
  };
  const { configProof, values, update } = await request(profile.server, '/device/resolve', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(query),
  });
  const { expires, signature } = configProof ?? {};
  const message = JSON.stringify(['now-config-v1', expires, query, values, null]).replace(
    /[^\x20-\x7e]/g,
    (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
  );
  const now = Date.now() / 1000;
  check(
    !update &&
      Number.isSafeInteger(expires) &&
      expires > now &&
      expires <= now + 330 &&
      typeof signature === 'string' &&
      verify(
        'sha256',
        Buffer.from(message),
        profile.configPublicKey,
        Buffer.from(signature, 'base64'),
      ),
    'The device response failed signature verification for ' + platform + '.',
  );
}

async function verifyBase({ dir }, project) {
  const admin = url(project.adminPort);
  await requireRunning(dir, project);
  const html = await request(admin, '/');
  check(
    html.includes('id="root"') && (await request(admin, '/api/health')).db === 'ok',
    'The admin page or SQLite health check failed.',
  );
  const actor = await request(admin, '/api/management/me', authorization(dir, 'admin.key'));
  check(actor.id === 'bootstrap' && actor.role === 'admin', 'Check the local administrator key.');
  return { admin, configKeyId: actor.configKeyId };
}

function authorization(dir, name) {
  return { headers: { authorization: 'Bearer ' + readSecret(dir, name) } };
}

async function verifyTarget(dir, base, target, profile, allowMaintenance) {
  const { admin, configKeyId } = base;
  const { platform, app } = target;
  check(
    configKeyId === publicDigest(profile.configPublicKey).slice(0, 16),
    'The local configuration key differs for ' + platform + '.',
  );
  const signing = await request(
    admin,
    '/api/management/apps/' + encodeURIComponent(app) + '/signing',
    authorization(dir, 'admin.key'),
  );
  check(
    signing.enabled && publicDigest(signing.publicKey) === publicDigest(profile.publicKey),
    'The release signing key differs from the local server for ' + platform + '.',
  );
  await signedConfig(profile, platform);

  const file = platform + '.ci';
  const me = privatePath(join(dir, file), false)
    ? await request(admin, '/api/management/me', authorization(dir, file), true)
    : null;
  if (!me) {
    const message =
      'Replace the missing, expired or revoked ' +
      file +
      ' credential in local Console with CI access to ' +
      app +
      ' / Staging only. Run kivri console to open it.';
    check(allowMaintenance, message);
    return message;
  }
  check(
    me.role === 'ci' &&
      me.scope?.app === app &&
      me.scope.deployments.length === 1 &&
      me.scope.deployments[0] === 'Staging' &&
      me.configKeyId === configKeyId,
    'Check the local Staging credential and configuration key for ' + platform + '.',
  );
}

// A previously disconnected installation has no app profile or links. Verify
// its original loopback services and saved public keys without touching the app.
export async function verifyDisconnected(locations, project) {
  const { dir, root } = locations;
  const base = await verifyBase(locations, project);
  const warnings = [];
  for (const target of project.platforms) {
    const { platform, app, version, runtime, deploymentKey } = target;
    check(platforms.includes(platform), 'Check the saved local platform.');
    const profile = {
      app,
      deployment: 'Staging',
      runtime,
      deploymentKey,
      appVersion: version,
      allowLocalHttp: true,
      server: url(project.devicePort),
      publicKey: readSecret(dir, platform + '.pub'),
      configPublicKey: readSecret(dir, 'config.pub'),
    };
    checkProfile(profile, platform);
    const pins = verifyProfileKeys(profile, platform);
    check(
      pins.includes(localKey(join(dir, platform + '.pem'), root).digest),
      'Check the saved local release key.',
    );
    const warning = await verifyTarget(dir, base, target, profile, true);
    if (warning) warnings.push(warning);
  }
  return { checks: ['admin', 'database', 'release-key', 'signed-config'], warnings };
}

export async function verifyApp(locations, project, allowMaintenance = false) {
  const { dir, root } = locations;
  const base = await verifyBase(locations, project);
  const checked = planApp({ ...locations, saved: { ...project, connected: true } }, {});
  check(
    !Object.keys(checked.edits).length,
    'Check the entry point and Android network configuration.',
  );
  const config = releaseProfiles(root);
  check(
    Object.keys(config ?? {}).length === project.platforms.length,
    'Unexpected platform profile.',
  );
  const warnings = new Set();
  for (const target of project.platforms) {
    const { app, platform } = target;
    const profile = config[platform];
    const flags = {
      ...initFlags(locations, project, target),
      'private-key-path': join(dir, platform + '.pem'),
    };
    const report = inspectProject([app, 'Staging'], flags);
    check(report.ok, report.errors.join(' '));
    for (const warning of report.warnings) warnings.add(warning);
    check(
      profile.server === url(project.devicePort) &&
        profile.deploymentKey === target.deploymentKey,
      'The device endpoint or deployment key differs from the original local profile.',
    );
    const warning = await verifyTarget(dir, base, target, profile, allowMaintenance);
    if (warning) warnings.add(warning);
  }
  return {
    checks: [
      'admin',
      'database',
      'sdk',
      'entry',
      'native',
      'version',
      'staging',
      'release-key',
      'signed-config',
    ],
    warnings: [...warnings],
  };
}
