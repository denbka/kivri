import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { check } from '../checks.mjs';
import { writePrivateJson } from '../config.mjs';
import { localLinks } from '../links.mjs';
import { consoleVersion, installedConsole, installConsole, sameLocalSchema } from './install.mjs';
import { running, startService, stopService } from './service.mjs';
import { checkLocalDatabase, stat, url } from './state.mjs';
import { verifyApp, verifyDisconnected } from './verify.mjs';

export async function upgradeConsole(locations, dryRun, progress) {
  const { dir, saved, adminDir } = locations;
  const from = installedConsole(saved);
  const to = consoleVersion;
  const needed = from !== to;
  check(
    !needed || (from === '0.3.0' && to === '1.0.0'),
    'Unsupported local upgrade. Use the CLI matching the existing installation.',
  );
  check(
    sameLocalSchema(adminDir),
    'The local database schemas differ. Keep the existing installation and consult the upgrade guide.',
  );
  checkLocalDatabase(dir, false);
  const connected = saved.connected;
  localLinks(saved, connected ? 'verify' : 'disconnected');
  const active = !!(await running(dir, saved));
  const plan = { ok: true, dryRun, from, to, needed, active, connected, stateDir: dir, adminDir };

  console.log('Local Console and API: ' + from + ' → ' + to);
  if (!connected)
    console.log('The app stays disconnected. Use kivri init --dry-run to plan a new connection.');
  if (!needed) {
    console.log('Already up to date. Run kivri console to start or check it.');
    return plan;
  }
  if (dryRun) {
    if (active) console.log('Stop this local Staging service with kivri console --stop.');
    console.log('Back up the stopped private directory: ' + dir);
    console.log(
      'Run kivri console --upgrade to install alongside the previous Console and verify Staging.',
    );
    console.log('The app, SDK, database schema, keys and ports stay in place.');
    return plan;
  }

  check(
    !active,
    'Run kivri console --stop and back up the private directory shown by --upgrade --dry-run before upgrading.',
  );
  const nextDir = join(dir, 'admin-' + randomBytes(8).toString('hex'));
  check(!stat(nextDir), 'Choose a clean local installation directory.');
  const installation = await installConsole({ adminDir: nextDir }, progress);
  const next = {
    ...saved,
    installation,
    adminDir: nextDir,
    previousInstallation: { version: from, adminDir, installation: saved.installation },
  };
  check(installedConsole(next) === to && sameLocalSchema(nextDir), 'Unexpected Console payload.');

  // A local restart must never provision a database or replace a credential.
  const target = { ...locations, adminDir: nextDir, saved: next };
  const started = await startService(target, next, false);
  try {
    const verified = connected
      ? await verifyApp(target, started, true)
      : await verifyDisconnected(target, started);
    if (!connected) await stopService(dir, started);
    for (const warning of verified.warnings) console.log('Check: ' + warning);
    console.log(
      (connected
        ? 'Verified local Staging at ' + url(started.adminPort)
        : 'Verified and stopped local Staging') +
        '. Previous Console: ' +
        adminDir,
    );
    return {
      ...plan,
      active: connected,
      adminDir: nextDir,
      previousAdminDir: adminDir,
      ...verified,
    };
  } catch (error) {
    // Keep the new pointer if we cannot establish that the candidate stopped.
    await stopService(dir, started);
    writePrivateJson(join(dir, 'project.json'), saved);
    throw error;
  }
}
