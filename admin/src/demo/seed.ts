import { addApp, apps, audit, date, id, keys, notification, projects, publicKey } from './state';
import { seedTrack } from './modules';
import { seedSettings } from './settings';
import { makeRelease } from './releases';

export const start = '#/Wallet-iOS/Production';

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
  audit.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
