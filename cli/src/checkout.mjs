import { realpathSync } from 'node:fs';
import { check, CheckError, releaseLabel } from './checks.mjs';
import { checkoutLink } from './links.mjs';
import { checkProfile, platforms, releaseProfiles } from './profiles.mjs';

export function checkout(flags) {
  let root;
  try {
    root = realpathSync(flags['project-dir'] ?? '.');
  } catch {
    throw new CheckError('Check --project-dir or run this command inside the app.');
  }

  const profiles = releaseProfiles(root);
  const available = platforms.filter((p) => profiles?.[p]);
  check(available.length, 'Run kivri init in the app first or select it with --project-dir.');
  check(
    !flags.platform || available.includes(flags.platform),
    'Choose a configured platform with ' + available.map((p) => '-p ' + p).join(' or ') + '.',
  );
  return { root, profiles, selected: flags.platform ? [flags.platform] : available };
}

export function targetFor({ root, profiles, selected }, flags, platform = selected[0]) {
  const profile = profiles[platform];
  checkProfile(profile, platform);
  check(
    !flags.app || flags.app === profile.app,
    'App differs from the profile. Check the project directory and platform before retrying.',
  );
  check(
    !flags.deployment || flags.deployment === profile.deployment,
    'Channel differs from the app profile. Check nowpush.config.json before retrying.',
  );
  const saved = checkoutLink(root, platform);
  // A Console setup on loopback must pin its own management URL.
  // Never infer that URL from an app profile or a global login.
  check(
    new URL(profile.server).protocol === 'https:' ||
      saved?.local ||
      (saved?.projectId &&
        new URL(saved.server).protocol === 'http:' &&
        saved.deviceServer === profile.server),
    'Missing local Staging link. Run kivri init --check in the original app.',
  );
  return { root, profiles, platform, profile, saved };
}

// Only a verified local project maps its management API to the Console
// on the same origin. A remote Console may live on a different private host.
export function localReviewUrl(saved, release) {
  if (
    !saved?.local ||
    !releaseLabel.test(release.label) ||
    !Number.isSafeInteger(release.revision) ||
    release.revision < 1
  )
    return;
  const path = [saved.app, saved.deployment, 'release', release.label, release.revision]
    .map(encodeURIComponent)
    .join('/');
  return new URL(saved.server).origin + '/#/' + path;
}

export function onePlatform({ selected }) {
  check(selected.length === 1, 'Choose one platform with -p ios or -p android.');
  return selected[0];
}
