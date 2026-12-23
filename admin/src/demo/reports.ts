import type { Analytics, Release, ReleaseSample, DeploymentStats, RecoveryRow } from '../api';
import {
  approved,
  apps,
  copy,
  date,
  env,
  live,
  projects,
  type Client,
  type Environment,
} from './state';

// Keep all views of a release on the same deterministic sample, including after a pause.
function sample(e: Environment, r: Release, days: number): ReleaseSample {
  const scale = days === 1 ? 0.18 : days === 7 ? 0.64 : 1;
  const devices = Math.round((e.devices * scale * (r.rollout ?? 100)) / 100);
  const failed = Math.floor(devices * (r.label === 'v3' ? 0.009 : 0.003));
  const failurePercent = devices ? Math.round((failed / devices) * 10000) / 100 : null;
  const reusePercent = r.label === 'v3' ? 84 : 92;
  const saved = Math.round((r.size * devices * reusePercent) / 100);
  return {
    label: r.label,
    appVersion: r.appVersion,
    runtime: r.runtime,
    releasedAt: r.releasedAt,
    devices,
    downloads: devices,
    succeeded: devices - failed,
    failed,
    bytes: r.size * devices - saved,
    saved,
    failurePercent,
    successPercent: failurePercent === null ? null : 100 - failurePercent,
    reusePercent,
  };
}

function totals(e: Environment, days: number) {
  const rows = e.history.filter(approved).map((r) => sample(e, r, days));
  return rows.reduce(
    (t, s) => ({
      installed: t.installed + s.succeeded,
      failed: t.failed + s.failed,
      downloaded: t.downloaded + s.downloads,
    }),
    { installed: 0, failed: 0, downloaded: 0 },
  );
}

function summary(e: Environment, days: number): DeploymentStats {
  const counts = totals(e, days);
  const active = e.history
    .filter(live)
    .filter((r, i, rows) => rows.findIndex((x) => x.runtime === r.runtime) === i);
  return {
    name: e.dep.name,
    devices: Math.min(counts.downloaded, e.devices),
    installs: counts.installed,
    downloads: counts.downloaded,
    failures: counts.failed,
    stops: e.history.filter((r) => r.stoppedAt).length,
    active: active.map(({ label, runtime, rollout }) => ({
      label,
      runtime,
      rollout: rollout ?? 100,
    })),
    pending:
      e.history.filter((r) => r.approval === 'pending').length +
      e.changes.filter((c) => c.status === 'pending').length,
    stopped: !!e.history[0]?.stoppedAt,
    held: active.some((r) =>
      r.automation?.steps.some(
        (n) => n > (r.rollout ?? 100) && n > (r.automation?.autoLimit ?? 100),
      ),
    ),
  };
}

function analytics(e: Environment, days: number): Analytics {
  const rows = e.history.filter(approved).map((r) => sample(e, r, days));
  const events: Analytics['events'] = rows.map((s) => ({
    type: 'download',
    subject: s.label,
    variant: '',
    count: s.downloads,
    devices: s.devices,
    bytes: s.bytes,
    saved: s.saved,
  }));
  const stats = summary(e, days);
  for (const s of e.settings.filter((s) => s.lifecycle.status === 'active')) {
    const count = Math.round((stats.devices * s.rollout) / 100);
    for (const variant of ['value', 'fallback']) {
      const devices = variant === 'value' ? count : stats.devices - count;
      events.push({
        type: 'exposure',
        subject: s.key,
        variant: variant + '@' + s.revision,
        devices,
        count: devices,
        bytes: 0,
        saved: 0,
      });
    }
  }
  const active: Analytics['active'] = [];
  let remaining = stats.devices;
  for (const r of e.history.filter(live)) {
    const devices = Math.min(remaining, sample(e, r, days).devices);
    if (devices) active.push({ subject: r.label, devices });
    remaining -= devices;
  }
  if (remaining) active.push({ subject: 'binary', devices: remaining });
  const span = Math.min(days, 30);
  function portion(total: number, i: number) {
    return Math.round((total * (i + 1)) / span) - Math.round((total * i) / span);
  }
  return {
    days,
    events,
    active,
    activity: e.activity.filter((row) => row.createdAt >= date(days * 1440)),
    reports: rows.flatMap(({ label, succeeded, failed, downloads }) => [
      { label, status: 'DeploymentSucceeded', count: succeeded },
      { label, status: 'DeploymentFailed', count: failed },
      { label, status: 'Downloaded', count: downloads },
    ]),
    daily: rows.length
      ? Array.from({ length: span }, (_, i) => ({
          day: date(i * 1440).slice(0, 10),
          downloads: portion(stats.downloads, i),
          installs: portion(stats.installs, i),
          failures: portion(stats.failures, i),
        }))
      : [],
    modules: e.tracks.flatMap(
      (t) =>
        t.current?.modules.map((m) => ({
          runtime: t.runtime,
          label: t.label!,
          name: m.name,
          version: m.version,
          team: m.team,
          loads: stats.devices * 3,
          loadedDevices: stats.devices,
          errors: stats.failures,
          affectedDevices: stats.failures,
        })) ?? [],
    ),
  };
}

export const reports = {
  metrics: async (a, d) => totals(env(a, d), 30),
  analytics: async (a, d, days) => copy(analytics(env(a, d), days)),
  recovery: async (a, d, label, days, group, page) => {
    const e = env(a, d);
    const approvedHere = e.history.filter(approved);
    const r = approvedHere.find((x) => x.label === label)!;
    const s = sample(e, r, days);
    const sequence = r.scope?.sequence ?? 0;
    const compatible = approvedHere.filter((x) => x.runtime === r.runtime);
    const later = compatible.find((x) => (x.scope?.sequence ?? 0) > sequence);
    const prior = compatible.find((x) => (x.scope?.sequence ?? 0) < sequence);
    const pageSize = 20;
    const same = Math.min(4, Math.floor(s.succeeded / 12));
    const delivery = same ? same + 2 : 0;
    const launch = s.failed;
    const newer = later ? Math.floor(launch * 0.8) : 0;
    const previous = Math.floor((launch - newer) / 2);
    const affected = launch + delivery;
    const waiting = Math.min(9, Math.ceil(s.devices / 1200));
    const staged = Math.ceil(waiting / 2);
    const confirmed = s.succeeded - same;
    const counts = { affected, waiting, staged: staged + Number(delivery > same), unknown: 0 };
    const offset = (page - 1) * pageSize;
    const rows: RecoveryRow[] = [];
    for (let i = offset; i < Math.min(offset + pageSize, counts[group]); i++) {
      const stagedAfterFailure = group === 'staged' && delivery > same && i === 0;
      const n = stagedAfterFailure
        ? same
        : group === 'affected'
          ? i
          : affected + (group === 'staged' ? waiting : 0) + i;
      const installation = (
        0x100000000000 +
        (((n + 1) * 0x136b0f51 + sequence * 0x1635d711b + 0x747c59f324) % 0xe00000000000)
      ).toString(16);
      const timeline: RecoveryRow['timeline'] = [];
      const ago = 8 + n;
      const step = (
        minutes: number,
        type: RecoveryRow['timeline'][number]['type'],
        version = label,
      ) => {
        timeline.push({ at: date(ago + minutes), type, label: version });
      };
      step(14, 'offered');
      const issue = group === 'affected' || stagedAfterFailure;
      const reason = issue ? (i < delivery ? (i % 2 ? 'timeout' : 'network') : 'launch') : null;
      let status: RecoveryRow['status'] = issue ? 'unknown' : group;
      let version: string | null = null;
      if (issue && i < delivery) {
        step(12, 'waiting');
        step(10, 'deliveryFailed');
        if (n < same) {
          status = 'same';
          version = label;
          step(5, 'staged');
          step(1, 'ready');
        } else if (n === same) {
          status = 'staged';
          step(5, 'staged');
        }
      } else if (issue) {
        step(12, 'staged');
        step(10, 'launchFailed');
        if (i < delivery + newer && later) {
          status = 'newer';
          version = later.label;
          step(1, 'ready', version);
        } else if (i < delivery + newer + previous) {
          status = 'previous';
          version = prior?.label ?? 'binary';
          step(1, 'running', version);
        }
      } else if (group === 'staged') step(9, 'staged');
      rows.push({ installation, reason, status, version, timeline });
    }
    return {
      days,
      label,
      group,
      page,
      pageSize,
      since: date(days * 1440),
      until: date(),
      total: confirmed + affected + waiting + staged,
      confirmed,
      ...counts,
      delivery,
      launch,
      same,
      newer,
      previous,
      recovered: same + newer,
      rows,
    };
  },
  comparison: async (a, d, days, label, base) => {
    const e = env(a, d);
    const rows = e.history.filter(approved).map((r) => sample(e, r, days));
    const candidate = rows.find((r) => !label || r.label === label) ?? null;
    const baseline =
      rows.find(
        (r) =>
          r.runtime === candidate?.runtime &&
          r.appVersion === candidate?.appVersion &&
          r !== candidate &&
          (!base || r.label === base),
      ) ?? null;
    const diff = (key: 'successPercent' | 'failurePercent' | 'reusePercent') =>
      candidate?.[key] != null && baseline?.[key] != null
        ? Math.round((candidate[key] - baseline[key]) * 100) / 100
        : null;
    const failurePp = diff('failurePercent');
    const reason = !candidate
      ? 'no_release'
      : !baseline
        ? 'no_baseline'
        : Math.min(candidate.devices, baseline.devices) < e.policy.minDevices
          ? 'low_sample'
          : null;
    return {
      days,
      since: date(days * 1440),
      until: date(),
      candidate,
      baseline,
      guard: copy(e.policy),
      reason,
      delta: { failurePp, successPp: diff('successPercent'), reusePp: diff('reusePercent') },
      status: reason
        ? 'insufficient'
        : e.policy.enabled && candidate!.failurePercent! >= e.policy.failurePercent
          ? 'threshold'
          : !failurePp
            ? 'stable'
            : failurePp > 0
              ? 'regression'
              : 'improved',
    };
  },
  projects: async (days) => ({
    days,
    asOf: date(),
    projects: copy(projects),
    capacity: { totalBytes: 64 * 2 ** 30, freeBytes: 42 * 2 ** 30 },
    apps: apps.map((a) => ({
      name: a.name,
      id: a.id,
      projectId: a.membership?.projectId ?? null,
      platform: a.membership?.platform ?? null,
      bytes: [
        ...new Map(
          a.environments.flatMap((e) => e.history.map((r) => [r.blobId, r.size] as const)),
        ).values(),
      ].reduce((x, y) => x + y, 0),
      deployments: a.environments.map((e) => summary(e, days)),
    })),
  }),
} satisfies Partial<Client>;
