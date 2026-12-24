import { constants, copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { check } from '../checks.mjs';
import { writePrivateJson } from '../config.mjs';
import { init } from '../init.mjs';
import { npmInstall } from './install.mjs';
import { appFile, archive } from './plan.mjs';
import { digest, readState, stat, url } from './state.mjs';

export function initFlags({ root, dir }, project, target) {
  return {
    'project-dir': root,
    platform: target.platform,
    'target-binary-version': target.version,
    runtime: target.runtime,
    'deployment-key': target.deploymentKey,
    server: url(project.devicePort),
    'allow-local-http': true,
    'public-key': join(dir, target.platform + '.pub'),
    'config-public-key': join(dir, 'config.pub'),
  };
}

function snapshot(root, files) {
  return files.map((name) => {
    const content = appFile(root, name, true);
    return { name, before: content ?? null };
  });
}

function restore(root, files) {
  for (const { name, before } of files) {
    const file = join(root, name);
    appFile(root, name, true);
    if (before === null) rmSync(file, { force: true });
    else writeFileSync(file, before);
  }
}

export function undoApp({ dir, root }) {
  const files = readState(dir, 'backup.json');
  check(files?.length, 'Missing original app files. Restore the project from version control.');
  for (const { name, after } of files) {
    const file = join(root, name);
    const message = 'A file changed after init. Save your edits before undoing: ' + name;
    check(stat(file), message);
    appFile(root, name);
    check(digest(readFileSync(file)) === after, message);
  }
  restore(root, files);
  rmSync(join(dir, 'backup.json'));
}

// Keep the original application sources and npm manifests until the new
// connection has passed the same checks available with init --check.
export async function connectApp(locations, project, plan, verify) {
  return applyMobile(
    locations,
    plan,
    async () => {
      for (const target of project.platforms)
        await init([target.app, 'Staging'], initFlags(locations, project, target), {
          quiet: true,
        });
    },
    async (files) => {
      const { dir, root } = locations;
      const checks = await verify();
      for (const file of files) file.after = digest(readFileSync(join(root, file.name)));
      writePrivateJson(join(dir, 'backup.json'), files);
      return checks;
    },
  );
}

export async function applyMobile({ root, adminDir }, plan, configure, finish) {
  const files = snapshot(root, plan.changes);
  try {
    if (plan.install) {
      const target = join(root, archive);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(join(adminDir, 'sdk.tgz'), target, constants.COPYFILE_EXCL);
      await npmInstall(
        root,
        ['install', '--workspaces=false', '--save-exact', './' + archive],
        'the React Native SDK',
      );
    }
    await configure();
    for (const [name, value] of Object.entries(plan.edits)) {
      const file = join(root, name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, value);
    }
    return await finish(files);
  } catch (error) {
    restore(root, files);
    throw error;
  }
}
