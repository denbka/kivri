import { depPath, terminalLine } from './arguments.mjs';
import { check, releaseLabel } from './checks.mjs';
import { compareBundles, comparisonRequest } from './comparison.mjs';
import { bundleRecovery, recoveryRequest } from './recovery.mjs';
import { editBundle, editRequest } from './bundle-edit.mjs';
import { checkout, localReviewUrl, onePlatform, targetFor } from './checkout.mjs';
import { api, resolveAuth } from './config.mjs';
import { checkLink, withProjectAuth } from './links.mjs';

function summary(r) {
  return {
    label: r.label,
    revision: r.revision,
    appVersion: r.appVersion,
    runtime: r.runtime,
    rollout: r.rollout ?? 100,
    isMandatory: r.isMandatory,
    isDisabled: r.isDisabled,
    stoppedAt: r.stoppedAt,
    signed: r.signed,
    approval: r.approval,
    releasedAt: r.releasedAt,
    description: r.description,
    packageHash: r.packageHash,
    expires: r.scope?.expires,
    targeted: !!r.audience,
    automatic: !!r.automation?.enabled,
  };
}

function printBundle(r, detail) {
  const status = [
    r.approval !== 'none' && r.approval,
    r.isDisabled && 'disabled',
    r.stoppedAt && 'stopped',
    r.expires && r.expires * 1000 <= Date.now() && 'expired',
    r.targeted && 'targeted',
    r.automatic && 'automatic',
    r.isMandatory && 'mandatory',
    !r.signed && 'unsigned',
  ].filter(Boolean);
  console.log(
    terminalLine(
      [
        r.label,
        r.appVersion,
        r.rollout + '%',
        ...status,
        terminalLine(r.description).slice(0, detail ? 1000 : 70),
      ].join('  '),
    ),
  );
  if (detail) {
    console.log(terminalLine(`Revision ${r.revision} · ${r.runtime} · ${r.releasedAt}`));
    console.log(terminalLine((r.signed ? 'Signed' : 'Unsigned') + ' · ' + r.packageHash));
  }
}

function listOptions(flags) {
  const limit = Number(flags.limit ?? 10);
  check(
    Number.isInteger(limit) && limit >= 1 && limit <= 100,
    'Use --limit with a number from 1 to 100.',
  );
  const text = flags.search?.trim().toLowerCase();
  check(text !== '', 'Use a nonempty --search term.');
  return { limit, text };
}

function list(rows, { limit, text }) {
  const matches = text
    ? rows.filter((r) =>
        [r.label, r.appVersion, r.runtime, r.description, r.packageHash].some((value) =>
          value?.toLowerCase().includes(text),
        ),
      )
    : rows;
  if (!matches.length)
    console.log(text ? 'No matching bundles.' : 'No signed bundles for this platform yet.');
  const bundles = matches.slice(0, limit).map(summary);
  bundles.forEach((r) => printBundle(r, false));
  return bundles;
}

export async function bundle([action, label, baseline], flags, _cmd, json) {
  const edit = ['update', 'enable', 'disable'].includes(action);
  check(
    action === 'list' ||
      action === 'compare' ||
      action === 'recovery' ||
      ((edit || action === 'show') && releaseLabel.test(label)),
    'Use kivri bundle list or specify a label, for example kivri bundle show v1.',
  );
  const comparison = action === 'compare' ? comparisonRequest(label, baseline, flags.days) : null;
  const recovery = action === 'recovery' ? recoveryRequest(label, flags) : null;
  const filters = action === 'list' ? listOptions(flags) : null;
  const request = edit ? editRequest(action, flags, json) : null;
  const project = checkout(flags);
  const { platform, profile, saved } = targetFor(project, flags, onePlatform(project));
  const { app, deployment: channel } = profile;
  const scope = { ok: true, app, channel, platform };
  // A bundle dry run reads the same scoped history as an actual change.
  // Never apply the offline build shortcut to these management operations.
  return withProjectAuth(saved, { edit: edit && !flags['dry-run'] }, async () => {
    if (saved) checkLink(saved, profile, {});
    const server = resolveAuth().server;
    const path = depPath(app, channel);
    const history = await api(path + '/history', { expectedServer: server });
    check(Array.isArray(history), 'Unexpected release history. Check the management URL.');
    const rows = history.filter((r) => r.signed && r.scope?.platform === platform);
    console.log(`${app} / ${channel}   ${platform}`);
    if (filters) return { ...scope, bundles: list(rows, filters) };

    const find = (name) => {
      const selected = rows.filter((r) => r.label === name);
      check(
        selected.length === 1,
        'Bundle not found for this platform and channel. Run kivri bundle list.',
      );
      return selected[0];
    };
    if (recovery)
      return { ...scope, recovery: await bundleRecovery({ rows, find, recovery, path, server }) };
    if (comparison) {
      const report = await compareBundles({ rows, find, comparison, path, server });
      return { ...scope, comparison: report };
    }
    const current = summary(find(label));
    printBundle(current, true);
    const { release, ...editResult } = request
      ? await editBundle({ bundle: current, request, flags, path, server })
      : {};
    const response = { ...editResult, bundle: release ? summary(release) : current };
    const reviewUrl = localReviewUrl(saved, response.bundle);
    if (reviewUrl) console.log(reviewUrl);
    return { ...scope, ...response, reviewUrl };
  });
}
