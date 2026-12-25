import { readFileSync, realpathSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { isAbsolute, join, resolve } from 'node:path';
import { percent } from './arguments.mjs';
import { check, CheckError, containsSecret, validName } from './checks.mjs';
import { api, resolveAuth, withLocalAuth, writePrivateJson } from './config.mjs';
import { readState, readSecret, stateDirectory, url } from './local/state.mjs';
import { home, managedKey, privatePath, privateDirectory } from './local-files.mjs';
import { kmsRegion } from './kms.mjs';
import { verifyProfileKeys } from './module-policy.mjs';
import { appPlatform, checkProfile, platforms, releaseProfiles } from './profiles.mjs';
import { localKey, signingSource } from './signing.mjs';

const file = join(home, 'projects.json');

const projectName = (name) =>
  typeof name === 'string' &&
  /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,99}$/u.test(name) &&
  name === name.trim() &&
  !containsSecret(name);

// Do not silently drop a damaged selector, deployment or saved rollout.
function validLink(item) {
  if (
    !projectName(item?.name) ||
    !platforms.includes(item.platform) ||
    !isAbsolute(item.root) ||
    !validName(item.app) ||
    !validName(item.deployment) ||
    typeof item.deviceServer !== 'string'
  )
    return false;
  if (
    item.projectId !== undefined &&
    (!/^[\w-]+$/.test(item.projectId) ||
      !item.server ||
      item.local ||
      item.deployment !== 'Staging')
  )
    return false;
  if (item.server !== undefined && (typeof item.server !== 'string' || !item.server))
    return false;
  if (
    item.local !== undefined &&
    (item.local !== true || !item.server || !item.keyPath || item.deployment !== 'Staging')
  )
    return false;
  if (
    item.rollout !== undefined &&
    (!Number.isInteger(item.rollout) || item.rollout < 1 || item.rollout > 100)
  )
    return false;
  if (item.input !== undefined && (!isAbsolute(item.input) || item.entryFile !== undefined))
    return false;
  if (item.entryFile !== undefined && (typeof item.entryFile !== 'string' || !item.entryFile))
    return false;
  if (item.kmsKeyId !== undefined) kmsRegion(item.kmsKeyId);
  if (item.keyPath !== undefined || item.keyDigest !== undefined)
    return !item.kmsKeyId && isAbsolute(item.keyPath) && /^[a-f0-9]{64}$/.test(item.keyDigest);
  return true;
}

function readLinks() {
  if (!privatePath(home, true) || !privatePath(file, false)) return [];
  try {
    const links = JSON.parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(links) || !links.every(validLink)) throw new Error();
    return links;
  } catch {
    throw new CheckError('Check ~/.kivri/projects.json. No links have been changed.');
  }
}

function saveLinks(links) {
  check(!containsSecret(JSON.stringify(links)), 'Remove credentials from the project link.');
  privateDirectory(home);
  writePrivateJson(file, links);
}

function choose(items) {
  check(items.length <= 1, 'Choose one platform with -p ios or -p android.');
  return items[0];
}

function summary({ name, platform, app, deployment, keyPath, kmsKeyId, rollout }) {
  const signer = keyPath ? 'PEM' : kmsKeyId ? 'KMS' : 'default';
  const rate = rollout ? ', rollout ' + rollout + '%' : '';
  console.log(`${name} → ${app} / ${deployment} (${platform}, ${signer}${rate})`);
  return { name, platform, app, deployment, signer, rollout };
}

function projectLink(name, flags, localServer) {
  const root = realpathSync(flags['project-dir'] ?? '.');
  const profiles = releaseProfiles(root);
  check(profiles, 'Run init first or use --project-dir to select the React Native project.');
  const enabled = platforms.filter((p) => profiles[p]);
  const platform = flags.platform ?? appPlatform(profiles, name) ?? choose(enabled);
  const profile = profiles[platform];
  check(profile, 'Run init to enable the selected platform.');
  checkProfile(profile, platform);
  const pins = verifyProfileKeys(profile, platform);
  const item = {
    name,
    root,
    platform,
    app: profile.app,
    deployment: profile.deployment,
    deviceServer: profile.server,
  };
  const server = localServer ?? resolveAuth({ optional: true })?.server;
  if (server) item.server = server;
  if (localServer) item.local = true;

  // Environment variables are ephemeral. Only an explicit link can persist a signer.
  if (flags['private-key-path'] || flags['kms-key-id']) {
    const { file, arn } = signingSource(flags);
    if (file) {
      const key = localKey(file, root);
      check(pins.includes(key.digest), 'The release key is not trusted by the local profile.');
      item.keyPath = key.path;
      item.keyDigest = key.digest;
    } else {
      kmsRegion(arn);
      item.kmsKeyId = arn;
    }
  }
  if (flags.input) item.input = resolve(flags.input);
  if (flags['entry-file']) item.entryFile = flags['entry-file'];
  if (flags.rollout) item.rollout = percent(flags.rollout);
  return item;
}

// Remember both platforms in one write. A Console login and a private
// local installation have different credentials, even when both use loopback.
export function consoleLinks({ root, project, server }, targets, save = false) {
  const links = readLinks();
  check(projectName(project.name), 'Check the project name before linking.');
  for (const item of links) {
    if (item.name !== project.name && item.root !== root) continue;
    check(
      item.projectId === project.id &&
        item.server === server &&
        item.name === project.name &&
        item.root === root &&
        !targets.some((t) => t.platform === item.platform),
      'Existing project link. Check kivri link and the current checkout.',
    );
  }
  if (!save) return;
  const entries = targets.map(({ platform, keyPath }) => ({
    ...projectLink(project.name, { platform, 'project-dir': root, 'private-key-path': keyPath }),
    projectId: project.id,
    server,
  }));
  saveLinks([...links, ...entries]);
}

// Reserve the whole project name so two checkouts cannot become an accidental
// pair of platforms. Commit both links with a single registry replacement.
export function localLinks({ root, name, platforms, adminPort }, action = 'check') {
  const links = readLinks();
  const own = (item) => item.name === name && item.root === root && item.local;
  if (action === 'remove') {
    if (links.some(own)) saveLinks(links.filter((item) => !own(item)));
    return;
  }
  check(
    !links.some((item) => item.name === name && !own(item)),
    'This project name is linked to another checkout or service. Choose --name or review kivri link.',
  );
  if (action === 'disconnected') {
    check(!links.some(own), 'Review stale local links before restarting a disconnected service.');
    return;
  }
  if (action === 'check') return;
  const dir = stateDirectory(root);
  const entries = platforms.map(({ platform }) =>
    projectLink(
      name,
      {
        platform,
        'project-dir': root,
        'private-key-path': join(dir, platform + '.pem'),
      },
      url(adminPort) + '/api',
    ),
  );
  const current = links.filter(own);
  check(
    current.every((item) => entries.some((next) => isDeepStrictEqual(item, next))),
    'The local link changed. Review kivri link before repeating init.',
  );
  if (action === 'verify')
    check(current.length === entries.length, 'Missing local link. Repeat init to restore it.');
  else if (current.length !== entries.length)
    saveLinks([...links.filter((item) => !own(item)), ...entries]);
}

export async function withProjectAuth(item, flags, task) {
  if (!item?.local || (!flags.preview && (flags['dry-run'] || flags.out))) return task();
  const dir = stateDirectory(item.root);
  const project = readState(dir, 'project.json');
  check(
    project?.connected &&
      project.root === item.root &&
      project.name === item.name &&
      project.platforms.some((t) => t.platform === item.platform && t.app === item.app) &&
      item.server === url(project.adminPort) + '/api' &&
      item.deviceServer === url(project.devicePort),
    'Check the local installation with npx --no-install kivri init --check.',
  );
  const { requireRunning } = await import('./local/service.mjs');
  const { requireConsoleVersion } = await import('./local/install.mjs');
  requireConsoleVersion(project);
  const verify = () => requireRunning(dir, project);
  await verify();
  const role = flags.edit ? 'operator' : 'ci';
  const file = item.platform + '.' + role;
  check(
    privatePath(join(dir, file), false),
    'Missing ' +
      file +
      '. Issue a local ' +
      role +
      ' key for this app in Staging only. See Local Staging in the CLI guide.',
  );
  return withLocalAuth(item.server, readSecret(dir, file), verify, async () => {
    const me = await api('management/me', { expectedServer: item.server });
    check(
      me.role === role &&
        me.scope?.app === item.app &&
        isDeepStrictEqual(me.scope.deployments, ['Staging']) &&
        !me.scope.teams,
      'Check the local ' + role + ' key and its Staging scope.',
    );
    return task();
  });
}

export function link([name], flags, command) {
  const links = readLinks();
  if (name === undefined && command === 'link' && !Object.keys(flags).length) {
    if (!links.length)
      console.log('No local projects. Run kivri link <project> in the app checkout.');
    return links.map(summary);
  }
  name = name?.normalize('NFC');
  check(projectName(name), 'Supply a project name, e.g. link Wallet.');
  check(
    !flags.platform || platforms.includes(flags.platform),
    'Choose a platform with -p ios or -p android.',
  );
  const matches = links.filter(
    (item) => item.name === name && (!flags.platform || item.platform === flags.platform),
  );
  if (command === 'unlink') {
    const removed = choose(matches);
    check(removed, 'No such local project link.');
    saveLinks(links.filter((item) => item !== removed));
    console.log('Removed the project link. Signing files are unchanged.');
    return { removed: true };
  }

  const item = projectLink(name, flags);
  const old = matches.find((entry) => entry.platform === item.platform);
  if (isDeepStrictEqual(old, item)) return summary(item);
  check(
    !old || flags.force,
    'This project is already linked. Check link and use --force to replace its local defaults.',
  );
  saveLinks([...links.filter((entry) => entry !== old), item]);
  return summary(item);
}

export function linkedProject(name, platform) {
  const links = readLinks().filter((item) => item.name === name);
  if (!links.length) return;
  const item = choose(links.filter((entry) => !platform || platform === entry.platform));
  check(item, 'This project is not linked for that platform. Run link with -p.');
  return item;
}

// A checkout may have several named links with different keys or rollouts.
// Never silently inherit one of them just because it was saved first.
export function checkoutLink(root, platform) {
  const matches = readLinks().filter((item) => item.root === root && item.platform === platform);
  check(
    matches.length <= 1,
    'Multiple links for this platform. Check kivri link and use kivri push <project>.',
  );
  return matches[0];
}

export function checkLink(item, profile, flags) {
  check(
    item.app === profile?.app &&
      item.deployment === profile.deployment &&
      item.deviceServer === profile.server,
    'The linked app, deployment or device server changed. Review the profile and run link again.',
  );
  if (item.server && (flags.preview || (!flags['dry-run'] && !flags.out)))
    check(
      item.server === resolveAuth().server,
      'The management server changed. Check login before replacing the link.',
    );
}

export function linkedSigner(root, platform, profile, flags, saved) {
  const localDefault = saved?.local && !flags['private-key-path'] && !flags['kms-key-id'];
  const { file, arn } = localDefault ? {} : signingSource(flags);
  if (file || arn || !profile) return flags;
  const path = realpathSync(root);
  const items = (saved ? [saved] : readLinks()).filter(
    (item) => item.root === path && item.platform === platform && (item.keyPath || item.kmsKeyId),
  );
  check(
    items.length <= 1,
    'Multiple signing links for this platform. Choose a signer with -k or --kms-key-id.',
  );
  const [item] = items;
  if (!item) {
    const path = managedKey(profile.app, 'private');
    return path ? { ...flags, 'private-key-path': path } : flags;
  }
  checkLink(item, profile, flags);
  if (item.kmsKeyId) return { ...flags, 'kms-key-id': item.kmsKeyId };
  const key = localKey(item.keyPath, root);
  check(
    key.digest === item.keyDigest,
    'The linked signing key changed. Verify the key and run link again.',
  );
  return { ...flags, 'private-key-path': key.path, linkedDigest: item.keyDigest };
}
