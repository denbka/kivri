import { randomBytes } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, publicDigest, publicPem, validName } from './checks.mjs';
import { writeKeyPair } from './commands.mjs';
import { api, resolveAuth, endpoint } from './config.mjs';
import { deliveryOptions, supportsAndroidDelivery } from './delivery.mjs';
import { init } from './init.mjs';
import {
  describeIntegration,
  integrationInfo,
  iosStep,
  requireIntegration,
} from './integration.mjs';
import { checkoutLink, consoleLinks } from './links.mjs';
import { keyDirectory, managedKey } from './local-files.mjs';
import { applyMobile } from './local/mobile.mjs';
import { planMobile } from './local/plan.mjs';
import { digest, read, stateDirectory } from './local/state.mjs';
import { signedConfig } from './local/verify.mjs';
import { deviceEndpoint, platforms, releaseProfiles } from './profiles.mjs';
import { localKey } from './signing.mjs';

const adminDir = fileURLToPath(new URL('../local/', import.meta.url));
const staging = 'Staging';

async function selection(id, flags) {
  check(typeof id === 'string' && /^[\w-]+$/.test(id), 'Copy the project ID from Console.');
  const { server } = resolveAuth();
  if (flags.server)
    check(
      endpoint(flags.server) === server,
      'Management server differs from Console. Check the login.',
    );
  const get = (path) => api('management/' + path, { expectedServer: server });
  const me = await get('me');
  check(
    me.configPublicKey && me.deviceServer,
    'Set PUBLIC_BASE_URL and the configuration signing key on the server.',
  );
  const configPublicKey = publicPem(me.configPublicKey);
  const configKeyId = publicDigest(configPublicKey).slice(0, 16);
  check(configKeyId === me.configKeyId, 'Check the server configuration key.');
  const device = deviceEndpoint(me.deviceServer, flags['allow-local-http']);
  const loopback = device.protocol === 'http:';
  check(
    !loopback ||
      (device.hostname === '127.0.0.1' &&
        new URL(server).protocol === 'http:' &&
        new URL(server).hostname === device.hostname),
    'For local HTTP use 127.0.0.1 on both endpoints. Otherwise use HTTPS.',
  );
  if (flags['device-server'])
    check(
      endpoint(flags['device-server']) === device.href.replace(/\/+$/, ''),
      'Device URL changed. Check the trusted deployment.',
    );
  if (flags['config-key-id'])
    check(
      flags['config-key-id'] === configKeyId,
      'Configuration key changed. Verify its ID independently.',
    );
  const data = await get('projects?days=1');
  const project = data.projects.find((p) => p.id === id);
  check(project, 'Project not found. Check the Console, login and access scope.');
  check(
    !flags.revision || String(project.revision) === flags.revision,
    'Project changed. Copy the current command from Console.',
  );
  const apps = data.apps.filter(
    (a) => a.projectId === id && (!flags.platform || a.platform === flags.platform),
  );
  check(
    apps.length && apps.every((a) => platforms.includes(a.platform) && validName(a.name)),
    'Check the project platforms or select one with -p ios or -p android.',
  );
  for (const app of apps) {
    check(
      app.deployments.some((d) => d.name === staging),
      'Add Staging to ' + app.name + ' or use manual init.',
    );
    if (!app.signingEnabled) {
      check(
        me.role === 'admin' && !app.deployments.some((d) => d.hasReleases),
        'An admin must set up signing for ' + app.name + ' first. Check existing releases.',
      );
      check(
        flags.register || flags['dry-run'],
        'Use --register to create the first signing keys. Preview with --dry-run.',
      );
    }
  }
  return { project, apps, server, device, loopback, configKeyId, configPublicKey, get };
}

// Scope generated keys to the management server and immutable app ID.
// Retain a pair after a failed request so a retry never replaces a key.
function signer(ctx, target, create) {
  const name = 'console-' + digest(JSON.stringify([ctx.server, target.id]));
  if (create && !managedKey(name, 'private')) writeKeyPair(keyDirectory(name, true), 3072);
  target.keyPath = managedKey(name, 'private');
  if (!target.keyPath && target.publicKey) target.keyPath = managedKey(target.app, 'private');
  if (!target.keyPath) return;
  target.publicKey ??= publicPem(read(managedKey(name, 'public')));
  check(
    localKey(target.keyPath, ctx.root).digest === publicDigest(target.publicKey),
    'The local key differs from the app signing key. Check your key backup.',
  );
}

async function prepare(ctx, plan) {
  for (const target of plan.platforms) {
    const app = ctx.apps.find((a) => a.platform === target.platform);
    const base = 'apps/' + encodeURIComponent(app.name);
    const deployments = await ctx.get(base + '/deployments');
    const stagingDeployment = deployments.find((d) => d.name === staging && d.appId === app.id);
    check(stagingDeployment?.key, 'Check Staging access and refresh the project.');
    const signing = await ctx.get(base + '/signing');
    check(signing.enabled === app.signingEnabled, 'Signing changed. Refresh the project.');
    Object.assign(target, {
      app: app.name,
      id: app.id,
      register: !signing.enabled,
      publicKey: signing.enabled ? publicPem(signing.publicKey) : undefined,
      deploymentKey: stagingDeployment.key,
      runtime: target.platform + '-' + randomBytes(12).toString('hex'),
    });
    signer(ctx, target, false);
  }
}

async function configure(ctx, plan, flags) {
  const server = ctx.device.href.replace(/\/+$/, '');
  for (const target of plan.platforms) {
    const { app, platform, version, runtime, deploymentKey } = target;
    if (target.register) signer(ctx, target, true);
    await init(
      [app, staging],
      {
        'project-dir': ctx.root,
        platform,
        runtime,
        server,
        'target-binary-version': version,
        'deployment-key': deploymentKey,
        'allow-local-http': ctx.loopback,
        delivery: flags.delivery,
      },
      {
        quiet: true,
        pins: { publicKey: target.publicKey, configPublicKey: ctx.configPublicKey },
      },
    );
  }
}

async function finish(ctx, targets) {
  const profiles = releaseProfiles(ctx.root);
  for (const t of targets) await signedConfig(profiles[t.platform], t.platform);
  const keys = targets
    .filter((t) => t.register)
    .map((t) => ({ appId: t.id, publicKey: t.publicKey }));
  if (keys.length)
    await api('management/projects/' + ctx.project.id + '/signing', {
      expectedServer: ctx.server,
      method: 'POST',
      json: { revision: ctx.project.revision, keys },
    });
  consoleLinks(ctx, targets, true);
}

export async function connect([id], flags) {
  const root = realpathSync(flags['project-dir'] ?? '.');
  stateDirectory(root);
  const dryRun = !!flags['dry-run'];
  const integration = integrationInfo(root);
  console.log(describeIntegration(integration));
  requireIntegration(integration, !integration.sdkDeclared);
  const ctx = { root, ...(await selection(id, flags)) };
  check(
    dryRun ||
      (flags.server && flags['device-server'] && flags['config-key-id'] && flags.revision),
    'Apply requires --server, --device-server, --config-key-id and --revision from the verified Console plan.',
  );
  const existing = releaseProfiles(root) ?? {};
  for (const platform of Object.keys(existing)) {
    const link = checkoutLink(root, platform);
    check(
      link?.projectId === id &&
        link.server === ctx.server &&
        link.app === existing[platform].app &&
        link.deployment === existing[platform].deployment &&
        link.deviceServer === existing[platform].server,
      'Existing OTA profile. Use a clean checkout or manual init.',
    );
  }
  const selected = ctx.apps.map((a) => a.platform).filter((p) => !existing[p]);
  check(selected.length, 'Already connected. Check kivri deploy --plan before building.');
  if (flags.delivery) {
    const delivery = deliveryOptions(flags.delivery);
    check(!delivery.push, 'Configure the push handler separately with manual init.');
    check(
      !selected.includes('android') || supportsAndroidDelivery(root),
      'Use Hermes and the React Native New Architecture for Android delivery.',
    );
  }
  const plan = planMobile(
    {
      root,
      selected,
      name: ctx.project.name,
      loopback: ctx.loopback,
      existingEntry: Object.keys(existing).length > 0,
    },
    flags,
    integration,
  );
  check(
    !plan.install || existsSync(join(adminDir, 'sdk.tgz')),
    'Install @kivri/react-native-sdk or use the full CLI archive.',
  );
  consoleLinks(ctx, plan.platforms);
  await prepare(ctx, plan);
  const steps = [];
  if (selected.includes('ios')) steps.push('iOS: ' + iosStep(integration) + ' Build in Release.');
  if (selected.includes('android')) {
    if (ctx.loopback) {
      const port = ctx.device.port || '80';
      steps.push('Android emulator: adb reverse tcp:' + port + ' tcp:' + port);
    }
    steps.push('Android: build and install the Release APK.');
  }
  steps.push('Open the app once. Change the JS, then submit to Staging:');
  for (const p of selected)
    steps.push('npx --no-install kivri deploy -p ' + p + ' -c Staging -i');
  const targets = plan.platforms.map(({ app, platform, version, register, keyPath }) => ({
    app,
    platform,
    version,
    signer: register ? 'register' : keyPath ? 'linked' : 'external',
  }));
  console.log(
    ctx.project.name +
      ' / Staging · ' +
      ctx.device.href.replace(/\/+$/, '') +
      ' · config key ' +
      ctx.configKeyId,
  );
  for (const t of targets)
    console.log(t.app + ' (' + t.platform + ' ' + t.version + ') · ' + t.signer);
  if (!dryRun)
    await applyMobile(
      { root, adminDir },
      plan,
      () => configure(ctx, plan, flags),
      () => finish(ctx, plan.platforms),
    );
  console.log((dryRun ? 'Would update: ' : 'Updated: ') + plan.changes.join(', '));
  if (!dryRun && targets.some((t) => t.signer === 'register'))
    console.log(
      'Back up the private signing keys under ~/.kivri/keys. Keep them outside the app.',
    );
  if (targets.some((t) => t.signer === 'external'))
    console.log('Use -k or --kms-key-id with deploy for an external signer.');
  if (dryRun)
    console.log(
      'Preview only. Verify both URLs, the configuration key ID and the revision. Apply with the pinned Console command.',
    );
  else console.log(steps.join('\n'));
  return {
    ok: true,
    dryRun,
    integration,
    project: ctx.project.name,
    revision: ctx.project.revision,
    server: ctx.server,
    deviceServer: ctx.device.href,
    configKeyId: ctx.configKeyId,
    targets,
    changes: plan.changes,
    steps,
  };
}
