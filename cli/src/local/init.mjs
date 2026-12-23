import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, CheckError } from '../checks.mjs';
import { writePrivateJson } from '../config.mjs';
import { localLinks } from '../links.mjs';
import { installConsole, prepareKeys } from './install.mjs';
import { connectApp, undoApp } from './mobile.mjs';
import { planApp } from './plan.mjs';
import { checkPorts, running, startService, stopService } from './service.mjs';
import { paths, readState, stateDirectory, url } from './state.mjs';
import { verifyApp } from './verify.mjs';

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
    console.log('Sign in with the key in ' + adminKeyFile);
    console.log('Stop with kivri console --stop');
    return { ok: true, name, adminUrl, deviceUrl: url(devicePort), ...verified };
  }
  const steps = [];
  if (platforms.some((t) => t.platform === 'ios'))
    steps.push('iOS simulator: run pod install in ios/, then rebuild in Release.');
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
    changes,
    ...verified,
    steps,
    push,
    deploy,
  };
}

async function setup(locations, flags, progress, plan) {
  const { root, dir, adminDir, saved } = locations;
  const file = join(dir, 'project.json');
  if (flags.stop || flags.undo) {
    if (flags.undo) {
      check(saved?.connected, 'No app connection to undo.');
      undoApp(locations);
      localLinks(saved, 'remove');
      writePrivateJson(file, { ...saved, connected: false });
      console.log('Original app files restored. Run npm install to refresh node_modules.');
    }
    await stopService(dir, saved);
    console.log('Stopped. The Console files, keys and database are unchanged.');
    return { ok: true, stopped: true, undone: !!flags.undo };
  }
  const { name, platforms, changes } = plan;
  if (flags['dry-run']) {
    console.log('Local Console and API: ' + adminDir);
    console.log('React Native app: ' + root);
    for (const t of platforms) console.log(t.app + ' / Staging (' + t.version + ')');
    console.log('Would update: ' + (changes.join(', ') || 'no files'));
    return { ok: true, dryRun: true, root, adminDir, name, platforms, changes };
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
  const reuse = saved && (await running(dir, saved));
  if (!reuse) {
    progress('Starting the loopback console and device API…');
    project = await startService(locations, project, !saved);
  }
  try {
    const verify = () => {
      progress('Checking the Console, SDK, native hosts and signed Staging responses…');
      return verifyApp(locations, project);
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
  const modes = ['check', 'stop', 'undo', 'dry-run'].filter((name) => flags[name]);
  check(modes.length <= 1, 'Choose one of --check, --stop, --undo or --dry-run.');
  const locations = paths(pos, flags);
  if (consoleOnly) {
    check(
      locations.saved?.connected && !locations.saved.provisioning,
      'No connected local Console. Run kivri init --dry-run in the app first.',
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
    check(
      !locations.saved?.provisioning || locations.saved.provisioning === 'awaiting-ports',
      'Local setup was interrupted. Check the original installation before retrying. No keys or database files were removed.',
    );
    plan = planApp(locations, flags);
    localLinks({ root: locations.root, name: plan.name, platforms: plan.platforms });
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
