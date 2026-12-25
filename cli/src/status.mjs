import semver from 'semver';
import { depPath, terminalLine } from './arguments.mjs';
import { check, CheckError, publicDigest, releaseLabel } from './checks.mjs';
import { checkout, onePlatform, targetFor } from './checkout.mjs';
import { approved, newest } from './comparison.mjs';
import { api, resolveAuth } from './config.mjs';
import { checkLink, withProjectAuth } from './links.mjs';
import { readRecovery, recoveryRequest } from './recovery.mjs';

const next = {
  empty: 'No signed release yet. Open the Release build, then run kivri deploy --plan.',
  missing: 'Label absent on this platform. Check kivri bundle list.',
  incompatible:
    'Check the runtime and binary version. Use the matching build or rebuild the app.',
  signer: 'The profile does not pin this release key. Check key rotation before rebuilding.',
  sequence: 'The profile excludes this sequence. Check the latest signed release.',
  review: 'Check the independent review decision in Console.',
  stopped: 'Offers stopped. Check recovery before changing the rollout.',
  disabled: 'Delivery is disabled. Check the rollout plan and review policy.',
  expired: 'The signed offer expired. Prepare a new signed release.',
  limited: 'Check the audience and rollout share. No installation has reported for this release.',
  unseen: 'No reports. Open a Release build and check kivri doctor, the device URL and network.',
  waiting: 'Keep the app online to finish the download. Inspect bundle recovery for details.',
  staged: 'Reopen the app and wait for the first usable screen.',
  unknown: 'Confirmation is missing. Check the SDK and crash monitor before expanding.',
  failure: 'Check bundle recovery and the last working build before expanding.',
  late: 'Failure after ready. Pause delivery and verify a compatible signed replacement.',
  confirmed: 'Launch reports received. Verify coverage and crash monitoring before expanding.',
};

function counters(data) {
  const keys = [
    'total',
    'confirmed',
    'affected',
    'recovered',
    'waiting',
    'staged',
    'unknown',
    'runtime',
    'runtimeRecovered',
  ];
  for (const key of keys)
    check(
      Number.isSafeInteger(data[key]) && data[key] >= 0 && data[key] <= data.total,
      'Check the recovery counters in Console.',
    );
  check(
    data.runtimeRecovered <= data.runtime &&
      data.runtime <= data.affected &&
      data.recovered <= data.affected &&
      data.affected + data.confirmed <= data.total,
    'Check the recovery counters in Console.',
  );
  return Object.fromEntries(keys.map((key) => [key, data[key]]));
}

function delivery(row, profile) {
  if (
    row.runtime !== profile.runtime ||
    !semver.satisfies(profile.appVersion, row.appVersion, { includePrerelease: true })
  )
    return 'incompatible';
  const keys = [profile.publicKey, ...(profile.publicKeys ?? [])];
  if (!keys.some((pem) => publicDigest(pem).slice(0, 16) === row.signingKeyId)) return 'signer';
  if (row.sequence <= (profile.minSequence ?? 0)) return 'sequence';
  if (!approved(row)) return 'review';
  if (row.stoppedAt) return 'stopped';
  if (row.isDisabled) return 'disabled';
  if (row.scope.expires * 1000 <= Date.now()) return 'expired';
}

export function launchState(row, report) {
  if (report.runtime > report.runtimeRecovered) return 'late';
  if (report.affected > report.recovered) return 'failure';
  if (report.unknown) return 'unknown';
  if (report.waiting) return 'waiting';
  if (report.staged) return 'staged';
  if (report.confirmed || report.recovered) return 'confirmed';
  return row.audience || (row.rollout ?? 100) < 100 ? 'limited' : 'unseen';
}

// HTTP Date may come from a proxy. Use it as a hint only, allowing for the
// entire request duration and the one-second granularity of the header.
export function clockWarning(header, started, received) {
  const time = Date.parse(header);
  if (!Number.isFinite(time) || received < started) return;
  const ahead = time > received ? 'management' : 'local';
  const delta = ahead === 'management' ? time - received : started - time - 1000;
  const atLeastSeconds = Math.floor(delta / 1000);
  if (atLeastSeconds > 20) return { ahead, atLeastSeconds };
}

async function inspect({ platform, profile, saved }, request) {
  if (saved) checkLink(saved, profile, {});
  const server = resolveAuth().server;
  const { app, deployment: channel, runtime, appVersion } = profile;
  const path = depPath(app, channel);
  let clock;
  const history = await api(path + '/history', {
    expectedServer: server,
    observeDate: (header, started, received) => {
      clock = clockWarning(header, started, received);
    },
  });
  check(Array.isArray(history), 'Check release history in Console.');
  const rows = history.filter((r) => r.signed && r.scope?.platform === platform);
  const current = request.label
    ? rows.find((r) => r.label === request.label)
    : (newest(rows.filter((r) => r.runtime === runtime)) ?? newest(rows));
  const target = {
    app,
    channel,
    platform,
    runtime,
    appVersion,
    ...(clock && { clockWarning: clock }),
  };
  if (!current) return { ...target, state: request.label ? 'missing' : 'empty' };
  const { label, revision, packageHash } = current;
  check(
    releaseLabel.test(label) &&
      Number.isSafeInteger(revision) &&
      /^[a-f0-9]{64}$/.test(packageHash),
    'Check the signed release in Console.',
  );
  const block = delivery(current, profile);
  let reports;
  if (approved(current))
    reports = counters(await readRecovery(path, server, { ...request, label }));
  const launch = reports && launchState(current, reports);
  // Stopping delivery cannot repair an app already running a faulty update.
  const state = launch === 'late' || launch === 'failure' ? launch : (block ?? launch);
  return { ...target, label, revision, packageHash, block, reports, state };
}

export async function status([label], flags) {
  const project = checkout(flags);
  if (label || flags.app) onePlatform(project);
  const request = recoveryRequest(label, flags);
  const targets = [];
  console.log(
    'Reporting installations · last ' + request.days + (request.days === 1 ? ' day' : ' days'),
  );
  // Use each profile's own credentials in turn, even on a partial failure.
  for (const platform of project.selected) {
    let row;
    try {
      const target = targetFor(project, flags, platform);
      row = await withProjectAuth(target.saved, {}, () => inspect(target, request));
      row.next = next[row.state];
    } catch (error) {
      row = {
        platform,
        state: 'unavailable',
        next:
          error instanceof CheckError
            ? error.message
            : 'Cannot read this target. Check the management URL, access and service.',
      };
    }
    const r = row.reports;
    const counts = r
      ? ' · ' +
        r.confirmed +
        ' confirmed · ' +
        r.staged +
        ' staged · ' +
        r.waiting +
        ' waiting · ' +
        r.affected +
        ' affected · ' +
        r.recovered +
        ' recovered · ' +
        r.unknown +
        ' unknown'
      : '';
    console.log(
      terminalLine(
        [platform, row.app, row.channel, row.label, row.state].filter(Boolean).join(' / ') +
          counts,
      ),
    );
    console.log('  ' + terminalLine(row.next));
    if (row.clockWarning) {
      const { ahead, atLeastSeconds } = row.clockWarning;
      console.log(
        '  Clock warning · ' +
          (ahead === 'management' ? 'Management HTTP Date' : 'Local clock') +
          ' is at least ' +
          atLeastSeconds +
          's ahead. Check UTC on the server, proxy and device.',
      );
    }
    targets.push(row);
  }
  return {
    ok: targets.every((t) => t.state !== 'unavailable' && t.state !== 'missing'),
    days: request.days,
    targets,
  };
}
