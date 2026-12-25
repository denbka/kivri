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
function sample(e: Environment, r: Release, days: number): ReleaseSample & { late: number } {
  const scale = days === 1 ? 0.18 : days === 7 ? 0.64 : 1;
  const devices = e.launches
    ? Number(e.launches.some((x) => x.label === r.label))
    : Math.round((e.devices * scale * (r.rollout ?? 100)) / 100);
  const late = r.runtimeFailures ?? 0;
  const failed = late + Math.floor(devices * (r.label === 'v3' ? 0.009 : 0.003));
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
    late,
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
      installed: t.installed + s.succeeded + s.late,
      failed: t.failed + s.failed,
      downloaded: t.downloaded + s.downloads,
    }),
    { installed: 0, failed: 0, downloaded: 0 },
  );
}

// Use the very same launch times as Recovery for the single-device exercise.
function launchSeries(launches: NonNullable<Environment['launches']>, hourly: boolean) {
  const buckets = new Map<
    string,
    { bucket: string; installs: number; downloads: number; failures: number }
  >();
  function at(timestamp: string) {
    const bucket = timestamp.slice(0, hourly ? 13 : 10);
    const row = buckets.get(bucket) ?? { bucket, installs: 0, downloads: 0, failures: 0 };
    buckets.set(bucket, row);
    return row;
  }
  for (const launch of launches) {
    const row = at(launch.ready);
    row.installs++;
    row.downloads++;
    if (launch.failure) at(launch.failure).failures++;
  }
  return [...buckets.values()];
}

// Distribute the same synthetic totals as Analytics across UTC buckets.
function series(days: number, asOf: string, counts: ReturnType<typeof totals>) {
  const size = days === 1 ? 3600000 : 86400000;
  const end = Date.parse(asOf);
  const start = end - days * 86400000;
  const buckets: { bucket: string; weight: number }[] = [];
  for (let time = Math.floor(start / size) * size; time <= end; time += size) {
    const length = Math.min(end, time + size) - Math.max(start, time);
    const weight = (length / size) * [8, 12, 9, 17, 15, 23, 18][buckets.length % 7];
    buckets.push({ bucket: new Date(time).toISOString().slice(0, days === 1 ? 13 : 10), weight });
  }
  const total = buckets.reduce((sum, row) => sum + row.weight, 0);
  let progress = 0;
  return buckets.map(({ bucket, weight }) => {
    const share = (n: number) =>
      Math.round((n * (progress + weight)) / total) - Math.round((n * progress) / total);
    const row = {
      bucket,
      installs: share(counts.installed),
      downloads: share(counts.downloaded),
      failures: share(counts.failed),
    };
    progress += weight;
    return row;
  });
}

function launchTime(
  e: Environment,
  label: string,
  type: RecoveryRow['timeline'][number]['type'],
) {
  const installation = e.launches?.find((x) => x.label === label);
  if (!installation) return;
  if (type === 'runtimeFailure') return installation.failure;
  if (type === 'ready') return installation.ready;
  const before = type === 'offered' ? 20000 : 15000;
  return new Date(Date.parse(installation.ready) - before).toISOString();
}

function newerConfirmation(e: Environment, r: Release) {
  return e.history.find(
    (candidate) =>
      approved(candidate) &&
      candidate.runtime === r.runtime &&
      (candidate.scope?.sequence ?? 0) > (r.scope?.sequence ?? 0) &&
      (!e.launches || e.launches.some((x) => x.label === candidate.label)),
  );
}

function summary(e: Environment, days: number, asOf?: string): DeploymentStats {
  const counts = totals(e, days);
  const active = e.history
    .filter(live)
    .filter((r, i, rows) => rows.findIndex((x) => x.runtime === r.runtime) === i);
  const latest = e.history[0];
  const incident = e.history.find((r) => r !== latest && r.runtimeFailures);
  const state = latest?.stoppedAt
    ? 'stopped'
    : latest?.isDisabled && latest.approval !== 'rejected'
      ? 'paused'
      : latest?.automation?.enabled && active.includes(latest) && (latest.rollout ?? 100) < 100
        ? 'automatic'
        : null;
  const rolloutStatus: DeploymentStats['rolloutStatus'] = state
    ? {
        state,
        label: latest.label,
        rollout: latest.rollout ?? 100,
        runtimeFailures: latest.runtimeFailures,
      }
    : undefined;
  const pendingReleases = e.history
    .filter((r, i, rows) => rows.findIndex((x) => x.runtime === r.runtime) === i)
    .filter((r) => r.approval === 'pending')
    .map(({ label, revision }) => ({ label, revision }));
  return {
    name: e.dep.name,
    protected: e.dep.protected,
    hasReleases: e.history.length > 0,
    ...(rolloutStatus && { rolloutStatus }),
    ...(incident?.runtimeFailures && {
      recoveryStatus: {
        label: incident.label,
        affected: incident.runtimeFailures,
        recovered: newerConfirmation(e, incident) ? incident.runtimeFailures : 0,
      },
    }),
    series: asOf
      ? e.launches
        ? launchSeries(e.launches, days === 1)
        : series(days, asOf, counts)
      : undefined,
    devices: Math.min(counts.downloaded, e.devices),
    installs: counts.installed,
    downloads: counts.downloaded,
    failures: counts.failed,
    stops: e.history.filter((r) => r.stoppedAt).length,
    active: active.map((r) => ({
      label: r.label,
      runtime: r.runtime,
      rollout: r.rollout ?? 100,
      ...(e.history.find((x) => x.runtime === r.runtime) === r &&
      !r.automation &&
      !r.composition &&
      (r.rollout ?? 100) < 100
        ? { manualRevision: r.revision, targeted: !!r.audience }
        : {}),
    })),
    pending: pendingReleases.length,
    pendingReleases,
    pendingSettings: e.changes.filter((c) => c.status === 'pending').length,
    stopped: !!e.history[0]?.stoppedAt,
    held: active.some((r) => r.guardState && r.guardState.status !== 'healthy'),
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
  for (const sample of rows) {
    if (sample.late)
      events.push({
        type: 'runtimeFailure',
        subject: sample.label,
        variant: '',
        devices: sample.late,
        count: sample.late,
        bytes: 0,
        saved: 0,
      });
  }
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
  const currentLabel = e.launches?.at(-1)?.label;
  if (currentLabel) {
    active.push({ subject: currentLabel, devices: 1 });
    remaining = 0;
  }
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
    health: rows.map(({ label, devices, failed }) => ({ label, devices, failed })),
    reports: rows
      .filter((s) => s.devices > 0)
      .flatMap(({ label, succeeded, failed, downloads, late }) => [
        { label, status: 'DeploymentSucceeded', count: succeeded + late },
        { label, status: 'DeploymentFailed', count: failed },
        { label, status: 'Downloaded', count: downloads },
      ]),
    daily: e.launches
      ? launchSeries(e.launches, false).map(({ bucket, ...row }) => ({ ...row, day: bucket }))
      : rows.length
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
    const later = newerConfirmation(e, r);
    const prior = compatible.find((x) => (x.scope?.sequence ?? 0) < sequence);
    const pageSize = 20;
    const same = Math.min(4, Math.floor(s.succeeded / 12));
    const delivery = same ? same + 2 : 0;
    const runtime = s.late;
    const launch = s.failed - runtime;
    const runtimeRecovered = later ? runtime : 0;
    const fixedLaunches = later ? Math.floor(launch * 0.8) : 0;
    const newer = fixedLaunches + runtimeRecovered;
    const previous = Math.floor((launch - fixedLaunches) / 2);
    const affected = launch + runtime + delivery;
    const waiting = e.launches ? 0 : Math.min(9, Math.ceil(s.devices / 1200));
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
        const at = launchTime(e, version, type);
        timeline.push({ at: at ?? date(ago + minutes), type, label: version });
      };
      step(14, 'offered');
      const issue = group === 'affected' || stagedAfterFailure;
      const late = issue && runtime && n === delivery;
      const reason = issue
        ? i < delivery
          ? i % 2
            ? 'timeout'
            : 'network'
          : late
            ? 'runtime'
            : 'launch'
        : null;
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
        if (late) {
          step(11, 'ready');
          step(10, 'runtimeFailure');
        } else step(10, 'launchFailed');
        if (i < delivery + newer && later) {
          status = 'newer';
          version = later.label;
          step(1, 'ready', version);
        } else if (!late && i < delivery + newer + previous + (newer ? 0 : runtime)) {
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
      runtime,
      runtimeRecovered,
      same,
      newer,
      previous,
      recovered: same + newer,
      changes: [
        ...(runtime || launch || delivery
          ? [
              {
                createdAt: date(10),
                subject: label,
                type: runtime ? 'runtimeFailure' : launch ? 'crash' : 'deliveryFailed',
              },
            ]
          : []),
        ...e.activity
          .filter(
            (row) =>
              row.createdAt >= date(days * 1440) &&
              (row.subject === label ||
                ['settingApproved', 'settingSaved', 'settingDisabled', 'settingDeleted'].includes(
                  row.type,
                )),
          )
          .slice(0, 12)
          .map(({ createdAt, type, subject, changeId }) => ({
            createdAt,
            type,
            subject,
            changeId,
          })),
      ].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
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
  coverage: async (name: string) => {
    const project = projects.find((p) => p.name === name);
    if (!project) throw Error('Project not found');
    const rows: import('../api').CoverageRow[] = [];
    for (const app of apps) {
      if (app.membership?.projectId !== project.id) continue;
      for (const environment of app.environments) {
        const seen = new Set<string>();
        for (const r of environment.history) {
          if (!r.runtime) continue;
          const key = JSON.stringify([r.runtime, r.appVersion]);
          if (seen.has(key)) continue;
          seen.add(key);
          const stats = sample(environment, r, 7);
          const confirmed = stats.devices ? stats.succeeded : null;
          rows.push({
            app: app.name,
            platform: app.membership.platform,
            deployment: environment.dep.name,
            runtime: r.runtime,
            appVersion: r.appVersion,
            contract: null,
            release: {
              label: r.label,
              revision: r.revision,
              packageHash: r.packageHash,
              rollout: r.rollout ?? 100,
            },
            state: r.stoppedAt
              ? 'stopped'
              : r.approval === 'pending' || r.approval === 'rejected'
                ? r.approval
                : r.isDisabled
                  ? 'paused'
                  : 'candidate',
            observed: stats.devices || null,
            confirmed,
            unconfirmed: confirmed === null ? null : stats.devices - confirmed,
          });
        }
      }
    }
    return { project: name, projectId: project.id, asOf: date(), days: 7, enabled: true, rows };
  },
  projects: async (days) => {
    const asOf = date();
    return {
      days,
      asOf,
      projects: copy(projects),
      capacity: { totalBytes: 64 * 2 ** 30, freeBytes: 42 * 2 ** 30 },
      apps: apps.map((a) => ({
        name: a.name,
        id: a.id,
        signingEnabled: a.signing.enabled,
        projectId: a.membership?.projectId ?? null,
        platform: a.membership?.platform ?? null,
        bytes: [
          ...new Map(
            a.environments.flatMap((e) => e.history.map((r) => [r.blobId, r.size] as const)),
          ).values(),
        ].reduce((x, y) => x + y, 0),
        deployments: a.environments.map((e) => summary(e, days, asOf)),
      })),
    };
  },
} satisfies Partial<Client>;
