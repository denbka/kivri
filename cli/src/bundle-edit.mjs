import { createInterface } from 'node:readline/promises';
import { percent, showReview } from './arguments.mjs';
import { api } from './config.mjs';
import { check, containsSecret } from './checks.mjs';

export function editRequest(action, flags, json) {
  check(!(flags['dry-run'] && flags.yes), 'Choose --dry-run or --yes, not both.');
  check(
    flags['dry-run'] || flags.yes || (!json && process.stdin.isTTY && process.stdout.isTTY),
    'Inspect with --dry-run. Use --yes to apply a change without a prompt.',
  );
  const expected = flags['expected-revision'];
  check(
    expected === undefined || /^[1-9]\d{0,9}$/.test(expected),
    'Use a positive --expected-revision from bundle show.',
  );

  if (action !== 'update') return { isDisabled: action === 'disable' };
  const request = {};
  if (flags.rollout !== undefined) request.rollout = percent(flags.rollout);
  if (flags.mandatory !== undefined) request.isMandatory = flags.mandatory;
  if (flags.description !== undefined) {
    check(!containsSecret(flags.description), 'Remove credentials from the release message.');
    request.description = flags.description;
  }
  check(Object.keys(request).length, 'Choose --rollout, --force-update or --message.');
  return request;
}

async function confirm() {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const reply = await prompt.question('Submit these changes? [y/N] ');
    check(/^y(es)?$/i.test(reply.trim()), 'Cancelled. No changes saved.');
  } finally {
    prompt.close();
  }
}

export async function editBundle({ bundle, request, flags, path, server }) {
  const { label, revision } = bundle;
  check(
    Number.isSafeInteger(revision) && revision > 0,
    'Missing release revision. Check the management server.',
  );
  check(
    !flags['expected-revision'] || String(revision) === flags['expected-revision'],
    'The release revision changed. Run kivri bundle show ' + label + ' and review it again.',
  );
  const changes = Object.fromEntries(
    Object.entries(request).filter(([field, value]) => value !== bundle[field]),
  );
  // A PATCH with a different manual percentage clears a running plan.
  check(
    changes.rollout === undefined || !bundle.automatic,
    'An automatic rollout is active. Edit the plan in Console or with kivri rollout.',
  );

  const dryRun = !!flags['dry-run'];
  const result = { changes, dryRun, applied: false };
  if (!Object.keys(changes).length) {
    console.log('Already matches. No changes saved.');
    return result;
  }

  if ('rollout' in changes) console.log(`Rollout  ${bundle.rollout}% → ${changes.rollout}%`);
  if ('isDisabled' in changes)
    console.log(
      changes.isDisabled
        ? 'Stop new delivery. Installed copies remain.'
        : 'Enable new delivery for eligible devices.',
    );
  if ('isMandatory' in changes)
    console.log(changes.isMandatory ? 'Make the update mandatory.' : 'Make the update optional.');
  if ('description' in changes)
    console.log(
      'New message  ' +
        JSON.stringify(changes.description).replace(
          /[\p{Cf}\p{Zl}\p{Zp}]/gu,
          (c) => '\\u{' + c.codePointAt(0).toString(16) + '}',
        ),
    );
  if (dryRun) {
    console.log(
      'No changes saved. The server checks write access and review rules on submission.',
    );
    return result;
  }
  if (!flags.yes) await confirm();

  const release = await api(path + '/release/' + label, {
    method: 'PATCH',
    json: { ...changes, revision },
    expectedServer: server,
  });
  console.log(`Updated ${label} · revision ${release.revision}`);
  showReview(release);
  return { ...result, applied: true, release };
}
