import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, CheckError } from '../checks.mjs';
import { writePrivateJson } from '../config.mjs';
import { localLinks } from '../links.mjs';
import { describeIntegration, integrationInfo, iosStep } from '../integration.mjs';
import {
  installConsole,
  prepareKeys,
  requireConsoleVersion,
  withNewRuntimes,
} from './install.mjs';
import { platforms as supported } from '../profiles.mjs';
import { connectApp, undoApp } from './mobile.mjs';
import { planApp } from './plan.mjs';
import { checkPorts, running, startService, stopService } from './service.mjs';
import { paths, readState, stat, stateDirectory, url, validPort } from './state.mjs';
import { upgradeConsole } from './upgrade.mjs';
import { verifyApp, verifyDisconnected } from './verify.mjs';

function summary({ root, dir, adminDir, consoleOnly }, project, changes, verified) {
  const { name, adminPort, devicePort } = project;
  const platforms = project.platforms.map(({ app, platform, version, runtime }) => ({
    app,
    platform,
    version,
    runtime,
  }));
  const adminUrl = url(adminPort);
  const adminKeyFile = join(dir, 'admin.key');
  if (consoleOnly) {
    console.log(`Console · ${name}   ${adminUrl}`);
    if (!project.connected)
      console.log(
        'The app stays disconnected. Use kivri init --dry-run to plan a new connection.',
      );
    for (const warning of verified.warnings) console.log('Check: ' + warning);
    console.log('Sign in with the key in ' + adminKeyFile);
    console.log('Stop with kivri console --stop');
    return {
      ok: true,
      name,
      connected: project.connected,
      adminUrl,
      deviceUrl: url(devicePort),
      ...verified,
    };
  }
  const steps = [];
  const integration = integrationInfo(root);
  if (platforms.some((t) => t.platform === 'ios'))
    steps.push('iOS simulator: ' + iosStep(integration) + ' Rebuild in Release.');
  if (platforms.some((t) => t.platform === 'android'))
    steps.push(
      'Android emulator: adb reverse tcp:' +
        devicePort +
        ' tcp:' +
        devicePort +
        ' and rebuild in Release.',
    );
  const target = platforms[0];
  const push =
    'npx --no-install kivri push ' +
    (name.includes(' ') ? JSON.stringify(name) : name) +
    ' ' +
    target.version +
    (platforms.length === 1 ? '' : ' -p ' + target.platform);
  console.log('Local Staging is ready for ' + name + '.');
  console.log('Console: ' + adminUrl + '   API: /api');
  console.log('Sign in with the key in ' + adminKeyFile);
  console.log('Checked: ' + verified.checks.join(', ') + '.');
  if (changes.length) console.log('Updated: ' + changes.join(', '));
  console.log(steps.join('\n'));
  const deploy = 'npx --no-install kivri deploy -p ' + target.platform;
  console.log('After the native build: ' + deploy);
  console.log('Check targets: npx --no-install kivri deploy --plan');
  console.log('Check launches: npx --no-install kivri status');
  console.log('Restart Console: npx --no-install kivri console');
  console.log('Stop Console: npx --no-install kivri console --stop');
  console.log('Disconnect the app: npx --no-install kivri init --undo');
  return {
    ok: true,
    root,
    adminDir,
    name,
    adminUrl,
    adminKeyFile,
    deviceUrl: url(devicePort),
    platforms,
    integration,
    changes,
    ...verified,
    steps,
    push,
    deploy,
  };
}

function disconnectedProject({ saved, dir }) {
  const targets = saved.platforms;
  check(
    saved.connected === false &&
      !saved.provisioning &&
      !stat(join(dir, 'backup.json')) &&
      validPort(saved.adminPort) &&
      validPort(saved.devicePort) &&
      saved.adminPort !== saved.devicePort &&
      Array.isArray(targets) &&
      targets.length > 0 &&
      targets.length <= 2 &&
      new Set(targets.map((target) => target.platform)).size === targets.length &&
      targets.every(
        ({ platform, app, deploymentKey }) =>
          supported.includes(platform) &&
          deploymentKey &&
          app === saved.name + (platform === 'ios' ? '-iOS' : '-Android'),
      ),
    'Incomplete local disconnection. Review the saved installation before restarting.',
  );
  localLinks(saved, 'disconnected');
}

async function setup(locations, flags, progress, plan) {
  if (flags.upgrade) return upgradeConsole(locations, !!flags['dry-run'], progress);
  const { root, dir, adminDir, saved } = locations;
  const file = join(dir, 'project.json');
  if (flags.stop || flags.undo) {
    if (flags.undo) {
      check(saved?.connected, 'No app connection to undo.');
      undoApp(locations);
      localLinks(saved, 'remove');
      writePrivateJson(file, { ...saved, connected: false });
      console.log(
        'Original app files restored. Refresh dependencies with the original package manager and rebuild.',
      );
    }
    await stopService(dir, saved);
    console.log('Stopped. The Console files, keys and database are unchanged.');
    return { ok: true, stopped: true, undone: !!flags.undo };
  }
  const { name, platforms, changes } = plan;
  const reconnect = !locations.consoleOnly && saved?.connected === false && !saved.provisioning;
  if (flags['dry-run']) {
    const { integration, install } = plan;
    const steps = [
      ...(reconnect
        ? ['Use a new runtime per platform. Earlier releases stay in local Staging.']
        : []),
      install ? 'Install the bundled SDK with npm.' : 'Use the installed SDK.',
      ...(platforms.some((t) => t.platform === 'ios') ? [iosStep(integration)] : []),
      'Build in Release. Keep local Staging out of production.',
      'Restore unchanged files with kivri init --undo.',
    ];
    console.log('Local Console and API: ' + adminDir);
    console.log('React Native app: ' + root);
    for (const t of platforms) console.log(t.app + ' / Staging (' + t.version + ')');
    console.log('Would update: ' + (changes.join(', ') || 'no files'));
    console.log(steps.join('\n'));
    return {
      ok: true,
      dryRun: true,
      root,
      adminDir,
      name,
      integration,
      steps,
      platforms,
      changes,
    };
  }
  if (flags.check) {
    localLinks(saved, 'verify');
    return summary(locations, saved, [], await verifyApp(locations, saved));
  }

  let project = saved;
  if (!project) {
    check(
      readdirSync(dir).every((name) => name === 'init.lock'),
      'Incomplete local installation. Restore the original state before continuing.',
    );
    const installation = await installConsole(locations, progress);
    const targets = prepareKeys(dir, platforms);
    project = {
      name,
      root,
      adminDir,
      installation,
      platforms: targets,
      adminPort: plan.adminPort,
      devicePort: plan.devicePort,
      connected: false,
    };
  }
  if (saved?.provisioning === 'awaiting-ports')
    project = { ...saved, adminPort: plan.adminPort, devicePort: plan.devicePort };
  if (reconnect) {
    // A disconnected app can have a different SDK or native build. Preserve
    // its deployment, never the runtime of an earlier installation.
    const targets = platforms.map((target) => {
      const previous = saved.platforms.find((item) => item.platform === target.platform);
      check(previous?.app === target.app, 'Check the original local application and platform.');
      return { ...target, deploymentKey: previous.deploymentKey };
    });
    project = { ...saved, platforms: withNewRuntimes(targets) };
  }
  const reuse = saved && (await running(dir, saved));
  if (!reuse) {
    progress('Starting the loopback console and device API…');
    project = await startService(locations, project, !saved);
  }
  try {
    if (locations.consoleOnly && !project.connected)
      return summary(locations, project, [], await verifyDisconnected(locations, project));
    const verify = () => {
      progress('Checking the Console, SDK, native hosts and signed Staging responses…');
      return verifyApp(locations, project, !!locations.consoleOnly);
    };
    let verified;
    if (project.connected) {
      verified = await verify();
      localLinks(project, 'save');
    } else {
      progress('Connecting the React Native app…');
      const current = planApp({ ...locations, saved: project }, flags);
      verified = await connectApp(locations, project, current, verify);
      try {
        localLinks(project, 'save');
        writePrivateJson(file, { ...project, connected: true });
      } catch (error) {
        undoApp(locations);
        localLinks(project, 'remove');
        throw error;
      }
    }
    return summary(locations, project, changes, verified);
  } catch (error) {
    if (!reuse) await stopService(dir, project);
    throw error;
  }
}

export async function initLocal(pos, flags, json, consoleOnly = false) {
  check(
    !flags.upgrade || (consoleOnly && !flags.check && !flags.stop),
    'Use kivri console --upgrade [--dry-run] on its own.',
  );
  check(
    !consoleOnly || !flags['dry-run'] || flags.upgrade,
    'Use kivri console --upgrade --dry-run to preview an upgrade.',
  );
  const modes = ['check', 'stop', 'undo', 'dry-run'].filter((name) => flags[name]);
  check(modes.length <= 1, 'Choose one of --check, --stop, --undo or --dry-run.');
  const locations = paths(pos, flags);
  if (consoleOnly) {
    check(
      locations.saved && !locations.saved.provisioning,
      'No local Console. Run kivri init --dry-run in the app first.',
    );
    locations.consoleOnly = true;
  }
  const progress = (message) => {
    if (!json) console.error(message);
  };
  check(
    !flags.check || locations.saved?.connected,
    'No connected local service. Run npx --no-install kivri init first.',
  );
  let plan;
  if (!flags.stop && !flags.undo) {
    if (locations.saved && !flags.upgrade) requireConsoleVersion(locations.saved);
    check(
      !locations.saved?.provisioning || locations.saved.provisioning === 'awaiting-ports',
      'Local setup was interrupted. Check the original installation before retrying. No keys or database files were removed.',
    );
    if (locations.saved && !locations.saved.connected && !locations.saved.provisioning)
      disconnectedProject(locations);
    if (consoleOnly && !locations.saved.connected) plan = {};
    else {
      const info = integrationInfo(locations.root);
      console.log(describeIntegration(info));
      try {
        plan = planApp(locations, flags, info);
      } catch (error) {
        if (error instanceof CheckError) error.integration = info;
        throw error;
      }
      localLinks({ root: locations.root, name: plan.name, platforms: plan.platforms });
    }
  }
  if (flags['dry-run'] || flags.check || (!locations.saved && (flags.stop || flags.undo)))
    return setup(locations, flags, progress, plan);
  if (plan && (!locations.saved || locations.saved.provisioning === 'awaiting-ports'))
    await checkPorts(plan, !!locations.saved);
  const dir = stateDirectory(locations.root, true);
  const lock = join(dir, 'init.lock');
  try {
    writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
  } catch {
    throw new CheckError('Another init may be running. Check the local init.lock file.');
  }
  try {
    check(
      JSON.stringify(locations.saved) === JSON.stringify(readState(dir, 'project.json')),
      'The local project changed. Repeat init.',
    );
    return await setup(locations, flags, progress, plan);
  } finally {
    rmSync(lock, { force: true });
  }
}
