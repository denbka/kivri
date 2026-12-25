import { createInterface } from 'node:readline/promises';
import { makeScope, percent } from './arguments.mjs';
import { check, containsSecret } from './checks.mjs';
import { checkout, localReviewUrl, onePlatform, targetFor } from './checkout.mjs';
import { releaseServer } from './config.mjs';
import { withProjectAuth } from './links.mjs';
import { checkTarget } from './preflight.mjs';
import { releasePins } from './profiles.mjs';
import { profileOptions, publishProfile } from './push.mjs';

// A plan only reads public profiles and link metadata. Never resolve a
// credential, run app code, contact a signer, or promise that a build will pass.
function planTarget(target, flags) {
  const { platform, profile, profiles } = target;
  const { app, deployment } = profile;
  const options = profileOptions(target, { ...flags, 'dry-run': true, preview: false });
  checkTarget([app, deployment], options);
  const appVersion = options['target-binary-version'];
  const scope = makeScope(app, deployment, platform, appVersion, options);
  releasePins(profiles, scope);
  return {
    app,
    platform,
    channel: deployment,
    appVersion,
    runtime: scope.runtime,
    rollout: options.rollout === undefined ? 100 : percent(options.rollout),
    isMandatory: !!options.mandatory,
    isDisabled: !!options.disabled,
    targeted: !!options.audience,
    source: options.input ? 'input' : 'metro',
    deployments: scope.deployments,
  };
}

function printTarget(target) {
  const { app, channel, platform, appVersion, runtime, rollout } = target;
  console.log(`${app} → ${channel}   ${platform} ${appVersion}   ${runtime}   ${rollout}%`);
  console.log(
    [
      target.source === 'input' ? 'Prepared bundle' : 'Metro',
      target.isMandatory ? 'mandatory' : 'optional',
      target.isDisabled ? 'disabled' : 'enabled',
      target.targeted && 'audience filter',
      target.deployments.length > 1 && 'scope: ' + target.deployments.join(', '),
    ]
      .filter(Boolean)
      .join(' · '),
  );
}

async function confirmTarget(project, flags) {
  check(
    process.stdin.isTTY && process.stdout.isTTY,
    'Interactive mode needs a terminal. Use -p or --plan in CI.',
  );
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const platform =
      project.selected.length === 1
        ? project.selected[0]
        : (await prompt.question('Platform (ios/android): ')).trim().toLowerCase();
    check(project.selected.includes(platform), 'Choose ios or android. No release created.');
    const target = targetFor(project, flags, platform);
    printTarget(planTarget(target, flags));
    const answer = await prompt.question('Build, sign and submit this update? [y/N] ');
    check(/^y(es)?$/i.test(answer.trim()), 'Cancelled. No release created.');
    return target;
  } finally {
    prompt.close();
  }
}

export async function deploy(_args, flags) {
  check(
    !flags.description || !containsSecret(flags.description),
    'Remove credentials from the release message.',
  );
  const project = checkout(flags);
  if (flags.plan) {
    check(
      !flags.interactive &&
        !flags['dry-run'] &&
        !flags.out &&
        !flags['source-map'] &&
        !flags['data-version'] &&
        !flags['reads-data'],
      'Use --plan alone to inspect targets. Check the prepared bundle and its metadata with kivri check.',
    );
    const targets = project.selected.map((p) => planTarget(targetFor(project, flags, p), flags));
    targets.forEach(printTarget);
    console.log('Plan only. No build, signing or upload.');
    return { ok: true, plan: true, uploaded: false, targets };
  }

  check(
    !flags.interactive || (!flags['dry-run'] && !flags.out),
    'Use --interactive only to submit an update.',
  );
  const target = flags.interactive
    ? await confirmTarget(project, flags)
    : targetFor(project, flags, onePlatform(project));
  return withProjectAuth(target.saved, flags, async () => {
    const server = releaseServer(flags);
    const result = await publishProfile({ ...target, server, concise: true }, flags);
    if (flags['dry-run'] || flags.out) return result;
    const reviewUrl = localReviewUrl(target.saved, result);
    console.log(
      reviewUrl ?? `Inspect with kivri bundle show ${result.label} -p ${target.platform}`,
    );
    return {
      ...result,
      reviewUrl,
      app: target.profile.app,
      channel: target.profile.deployment,
      platform: target.platform,
    };
  });
}
