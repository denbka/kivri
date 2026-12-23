import { existsSync, realpathSync } from 'node:fs';
import semver from 'semver';
import { check, CheckError } from './checks.mjs';
import { api, releaseServer } from './config.mjs';
import { checkLink, linkedProject, withProjectAuth } from './links.mjs';
import { appPlatform, platforms, releaseProfiles } from './profiles.mjs';
import { releaseReact } from './release.mjs';

// Scoped CI credentials cannot list apps. Linked projects and exact app names
// work entirely from local data, including offline signing and archive export.
async function serverPlatform(name, profiles, platformFilter, server) {
  const hint = 'Use the exact app name or run kivri link <project> first.';
  check(server, 'Local signing needs a known project. ' + hint);
  let apps;
  try {
    apps = await api('management/apps', { expectedServer: server });
  } catch {
    throw new CheckError('Cannot list projects. Check login and permissions. ' + hint);
  }
  check(Array.isArray(apps), 'Unexpected app list. Check the management URL.');
  const matches = platforms.filter((platform) => {
    const profile = profiles[platform];
    if (!profile || (platformFilter && platform !== platformFilter)) return false;
    return apps.some(
      (app) =>
        app.name === profile.app &&
        app.membership?.platform === platform &&
        app.membership.project?.name === name &&
        app.deployments?.some(
          (dep) => dep.name === profile.deployment && dep.key === profile.deploymentKey,
        ),
    );
  });
  check(matches.length, 'No matching project, platform and deployment in this checkout. ' + hint);
  check(matches.length === 1, 'Choose one platform with -p ios or -p android.');
  return matches[0];
}

export async function push([name, version], flags) {
  check(name, 'Use kivri push <project> [version].');
  check(!version || !flags['target-binary-version'], 'Use a positional version or -t, not both.');
  check(
    version === undefined || semver.valid(version) === version,
    'Use an exact binary version like 1.0.0 or pass a range with -t.',
  );

  check(
    !flags.platform || platforms.includes(flags.platform),
    'Choose a platform with -p ios or -p android.',
  );
  name = name.normalize('NFC');
  const saved = linkedProject(name, flags.platform);
  return withProjectAuth(saved, flags, () => publish(name, version, flags, saved));
}

async function publish(name, version, flags, saved) {
  const current = existsSync('nowpush.config.json');
  const root = realpathSync(flags['project-dir'] ?? (current ? '.' : (saved?.root ?? '.')));
  if (saved)
    check(
      root === saved.root,
      'Different project directory. Verify the checkout and run link again.',
    );
  const profiles = releaseProfiles(root);
  check(profiles, 'Run init in the React Native project or select it with --project-dir.');
  const server = releaseServer(flags);
  const platform =
    saved?.platform ??
    appPlatform(profiles, name, undefined, flags.platform) ??
    (await serverPlatform(name, profiles, flags.platform, server));
  return publishProfile({ root, profiles, platform, saved, server }, flags, version);
}

export function profileOptions({ root, profiles, platform, saved }, flags, version) {
  const profile = profiles[platform];
  if (saved) checkLink(saved, profile, flags);
  check(profile?.runtime, 'Run init to configure a signed runtime before publishing.');
  const options = {
    ...flags,
    platform,
    runtime: flags.runtime ?? profile.runtime,
    'target-binary-version': version ?? flags['target-binary-version'] ?? profile.appVersion,
    'project-dir': root,
  };
  if (saved?.rollout) options.rollout ??= String(saved.rollout);
  if (!flags.input && !flags['entry-file']) {
    if (!flags.dev) options.input = saved?.input;
    options['entry-file'] = saved?.entryFile;
  }
  return options;
}

export function publishProfile(target, flags, version) {
  const { profiles, platform, saved, server } = target;
  const profile = profiles[platform];
  const options = profileOptions(target, flags, version);
  return releaseReact([profile.app, flags.deployment ?? profile.deployment], options, {
    saved,
    profiles,
    server,
    concise: target.concise,
  });
}
