import type { Environment } from './state';
import type { Platform } from '../api';
import { addApp, apps, audit, date, id, keys, notification, projects, publicKey } from './state';
import { seedTrack } from './modules';
import { seedSettings } from './settings';
import { makeRelease } from './releases';

export const start = '#projects/wallet';

// The same incident, at two different points in recovery. A newly
// approved replacement has no confirmation until the demo user opens it.
function seedIncident(e: Environment, platform: Platform, description: string) {
  const first = e.history[0];
  first.releasedAt = date(180);
  const started = Date.now() - 97 * 60000;
  const stopped = new Date(started + 16000).toISOString();
  const failed = makeRelease(e, platform, 2, description);
  Object.assign(failed, {
    submittedBy: 'Morgan',
    requestedBy: 'Morgan',
    reviewedBy: 'Sam',
    approval: 'approved',
    releasedAt: date(100),
    stageStartedAt: date(98),
    stoppedAt: stopped,
    isDisabled: true,
    rollout: 5,
    runtimeFailures: 1,
    automation: {
      enabled: true,
      steps: [5, 25, 100],
      autoLimit: 25,
      intervalMinutes: 1,
      minDevices: 1,
      failurePercent: 25,
    },
    stageReport: { until: stopped, devices: 1, observed: 0, failed: 1, downloads: 1 },
  });
  e.history.unshift(failed);
  e.launches = [
    { label: first.label, ready: date(175) },
    {
      label: failed.label,
      ready: new Date(started).toISOString(),
      failure: new Date(started + 15000).toISOString(),
    },
  ];
  e.activity.push({
    id: id(),
    type: 'autoStop',
    subject: failed.label,
    variant: '1/1',
    createdAt: stopped,
  });
  if (platform === 'ios') {
    const fixed = makeRelease(e, platform, 3, '↩ v1 · ' + first.description);
    Object.assign(fixed, {
      submittedBy: 'Morgan',
      requestedBy: 'Morgan',
      reviewedBy: 'Sam',
      approval: 'approved',
      releasedAt: date(50),
      isMandatory: true,
      originalLabel: first.label,
      releaseMethod: 'Rollback',
      packageHash: first.packageHash,
      blobId: first.blobId,
      blobSha256: first.blobSha256,
      size: first.size,
    });
    e.history.unshift(fixed);
    e.launches.push({ label: fixed.label, ready: date(48) });
    e.activity.unshift({
      id: id(),
      type: 'Rollback',
      subject: fixed.label,
      variant: '100%',
      createdAt: fixed.releasedAt,
    });
  }
}

export function reset(descriptions: readonly string[]) {
  projects.length = apps.length = keys.length = audit.length = 0;
  const wallet = { id: 'wallet', name: 'Wallet', revision: 1 };
  projects.push(wallet);
  for (const platform of ['ios', 'android'] as const) {
    const ios = platform === 'ios';
    const a = addApp(ios ? 'Wallet-iOS' : 'Wallet-Android', wallet, platform);
    a.signing = { ...a.signing, enabled: true, keyId: 'demo-' + platform, publicKey };
    keys.push({
      id: id(),
      name: 'ci-' + platform,
      role: 'ci',
      createdAt: date(28000),
      expiresAt: date(-70000),
      revokedAt: null,
      scope: { app: a.name, deployments: ['Staging'] },
    });
    for (const e of a.environments) {
      const prod = e.dep.name === 'Production';
      e.devices = prod ? (ios ? 18420 : 26780) : 124;
      e.dep.protected = prod;
      e.policy.enabled = prod;
      e.review.enabled = prod;
      for (let n = 1; n <= (prod ? 4 : 5); n++) {
        const r = makeRelease(e, platform, n, descriptions[n - 1]);
        const pending = prod && ios && n === 4;
        r.submittedBy = r.requestedBy = 'Morgan';
        r.releasedAt = date([0, 29520, 12480, 4300, 84, 12][n]);
        if (prod && !pending) {
          r.approval = 'approved';
          r.reviewedBy = 'Sam';
        }
        if (n === 4 && prod) {
          r.rollout = ios ? 10 : 50;
          r.automation = {
            steps: [10, 25, 50, 100],
            enabled: true,
            autoLimit: 50,
            intervalMinutes: 30,
            minDevices: 50,
            failurePercent: 2,
          };
          r.stageStartedAt = r.releasedAt;
        }
        e.history.unshift(r);
        e.activity.unshift({
          id: id(),
          type: 'Upload',
          subject: r.label,
          variant: r.rollout + '%',
          createdAt: r.releasedAt,
        });
      }
      seedTrack(e, platform);
      seedSettings(e);
      e.deliveries = [
        { ...notification('Upload', 'webhook', true), createdAt: date(84) },
        { ...notification('approved', 'sentry'), createdAt: date(4300) },
      ];
      audit.push({
        id: id(),
        actor: 'Morgan',
        role: 'operator',
        method: 'POST',
        path: '/management/apps/' + a.name + '/deployments/' + e.dep.name + '/release',
        createdAt: e.history[0].releasedAt,
        status: 201,
        detail: e.history[0].label,
      });
    }
  }
  // Include different combinations of platform, reports and review state in the directory.
  for (const [name, platforms, devices, review] of [
    ['Transit', ['ios', 'android'], 1, false],
    ['Merchant', ['android'], 6400, false],
    ['Beacon', ['ios'], 72, true],
    ['Courier', ['ios', 'android'], 104, false],
    ['Pocket', ['android'], 35, false],
    ['Studio', ['ios', 'android'], 0, false],
  ] as const) {
    const project = { id: name.toLowerCase(), name, revision: 1 };
    projects.push(project);
    for (const platform of platforms) {
      const a = addApp(name + (platform === 'ios' ? '-iOS' : '-Android'), project, platform);
      if (!devices) continue;
      a.signing = { ...a.signing, enabled: true, keyId: a.id, publicKey };
      for (const e of a.environments) {
        const production = e.dep.name === 'Production';
        if (name === 'Transit' && !production) continue;
        e.devices = production ? devices : Math.ceil(devices / 5);
        e.dep.protected = production;
        const r = makeRelease(e, platform, 1, descriptions[0]);
        r.submittedBy = r.requestedBy = 'Morgan';
        r.releasedAt = date(1600);
        if (production && !review) {
          r.approval = 'approved';
          r.reviewedBy = 'Sam';
        }
        e.history.push(r);
        if (production && name === 'Transit') seedIncident(e, platform, descriptions[1]);
      }
    }
  }
  audit.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
