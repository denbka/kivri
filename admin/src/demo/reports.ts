import type { Analytics, Release, ReleaseSample, DeploymentStats } from '../api';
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
