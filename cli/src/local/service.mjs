import { createServer } from 'node:net';
import { fork } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { check, CheckError } from '../checks.mjs';
import { writePrivateJson } from '../config.mjs';
import { environment, installationDigest } from './install.mjs';
import { checkLocalDatabase, readState, url, validPort } from './state.mjs';

const stopped = 'The local console is stopped. Run npx --no-install kivri init in the app.';
const mismatch = 'Another service owns the local port. Stop it before running init.';

// Fail before creating any keys, database or admin files on a fresh install.
// The service still binds its own sockets and handles races at startup.
export async function checkPorts({ adminPort, devicePort }, retry = false) {
  const hint = retry ? '. Free it and run init again.' : '. Free it or choose another port.';
  for (const port of [adminPort, devicePort]) {
    if (port === undefined) continue;
    await new Promise((resolve, reject) => {
      const socket = createServer((connection) => connection.destroy());
      socket.once('error', (error) =>
        reject(
          new CheckError(
            error.code === 'EADDRINUSE'
              ? 'Local port is in use: ' + port + hint
              : 'Cannot listen on 127.0.0.1:' + port + '. Choose another port.',
          ),
        ),
      );
      socket.listen(port, '127.0.0.1', () => socket.close(resolve));
    });
  }
}

export async function running(dir, project) {
  const session = readState(dir, 'running.json');
  if (!session) return false;
  check(
    validPort(project.adminPort) && validPort(project.devicePort),
    'Invalid local server ports.',
  );
  let response;
  try {
    // Synchronous Metro builds can outlast the local server's idle timeout.
    // Always probe a fresh connection, including immediately before an upload.
    response = await fetch(url(project.adminPort) + '/_local', {
      headers: { connection: 'close' },
      signal: AbortSignal.timeout(2500),
      redirect: 'error',
    });
  } catch (error) {
    if (error.cause?.code === 'ECONNREFUSED') return false;
    throw new CheckError(mismatch);
  }
  const status = await response.json().catch(() => ({}));
  check(
    response.ok &&
      /^[a-f0-9]{64}$/.test(session.instance) &&
      status.instance === session.instance,
    mismatch,
  );
  return session;
}

export async function requireRunning(dir, project) {
  check(await running(dir, project), stopped);
}

export async function stopService(dir, project) {
  const session = project && (await running(dir, project));
  if (!session) return;
  const response = await fetch(url(project.adminPort) + '/_local/stop', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + session.stop },
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  check(
    response.status === 202,
    'Cannot stop the local service. Check the original installation.',
  );
  for (let i = 0; i < 60; i++) {
    await delay(50);
    if (!(await running(dir, project))) {
      rmSync(join(dir, 'running.json'), { force: true });
      return;
    }
  }
  throw new CheckError('The local API is still shutting down. Retry init --stop.');
}

export async function startService({ dir, adminDir }, project, fresh) {
  checkLocalDatabase(dir, fresh);
  check(
    installationDigest(adminDir) === project.installation,
    'Local Console files changed. Restore the original installation before restarting.',
  );
  const file = join(dir, 'project.json');
  const awaitingPorts = project.provisioning === 'awaiting-ports' && !project.connected;
  // Consume the retry before starting. If the child or installer exits during
  // provisioning we cannot assume the project and its CI keys are absent.
  if (fresh || awaitingPorts) writePrivateJson(file, { ...project, provisioning: 'starting' });
  const child = fork(join(adminDir, 'scripts/local-service.mjs'), [], {
    cwd: dir,
    env: {
      PATH: environment().PATH,
      HOME: dir,
      USERPROFILE: dir,
      TMPDIR: dir,
      TEMP: dir,
      TMP: dir,
    },
    execArgv: [],
    detached: true,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  const result = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new CheckError('Local startup timed out.'));
    }, 90000);
    function done(value) {
      clearTimeout(timer);
      resolve(value);
    }
    child.once('error', () => done());
    child.once('exit', () => done());
    child.once('message', done);
    child.send({
      name: project.name,
      platforms: project.platforms,
      adminPort: project.adminPort,
      devicePort: project.devicePort,
      fresh,
      awaitingPorts,
    });
  });
  // Both listener binds precede creation of the local project.
  if ((fresh || awaitingPorts) && result?.awaitingPorts === true)
    writePrivateJson(file, { ...project, provisioning: 'awaiting-ports' });
  check(
    result?.ok,
    result?.message ??
      'Could not start the local console. Check Node and the installed server files.',
  );
  try {
    const { instance, stop, adminPort, devicePort, platforms } = result;
    const updated = { ...project, adminPort, devicePort, platforms };
    delete updated.provisioning;
    writePrivateJson(join(dir, 'running.json'), { instance, stop });
    writePrivateJson(file, updated);
    child.send('keep');
    child.unref();
    return updated;
  } catch (error) {
    child.disconnect();
    throw error;
  }
}
