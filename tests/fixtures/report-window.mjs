import assert from 'node:assert/strict';
import { dashboard } from '../../server/dist/management/projects.js';
import { analytics } from '../../server/dist/device/monitor.js';
import { outcomes } from '../../server/dist/control/comparison.js';
import { recovery } from '../../server/dist/control/recovery.js';

// Run on an isolated schema. The same fixture also runs under multiple PostgreSQL
// session time zones. Keep one report just inside and one just outside the day.
export async function checkReportWindow(db, name) {
  const app = await db.app.create({ data: { name } });
  const dep = await db.deployment.create({
    data: { appId: app.id, name: 'Stage', key: name },
  });
  const deploymentId = dep.id;
  const label = 'v1';
  await db.release.create({
    data: {
      deploymentId,
      label,
      runtime: 'ios-1',
      appVersion: '1',
      sequence: 1,
      signed: true,
      packageHash: 'fixture',
      blobId: 'bundle',
      size: 1,
    },
  });
  const now = new Date();
  const ago = (hours) => new Date(+now - hours * 3600000);
  for (const hours of [1, 23, 25]) {
    const createdAt = ago(hours);
    const device = String(hours);
    const status = hours === 23 ? 'DeploymentFailed' : 'DeploymentSucceeded';
    await db.statusReport.create({
      data: { deploymentId, label, status, createdAt, clientUniqueId: device },
    });
    for (const type of ['running', hours === 1 ? 'ready' : 'crash']) {
      await db.event.create({ data: { deploymentId, type, subject: label, createdAt, device } });
    }
  }

  const actor = { role: 'viewer', scope: { app: name, deployments: ['Stage'] } };
  const overview = await dashboard(db, {}, actor, 1);
  const [stats] = overview.apps[0].deployments;
  assert.deepEqual([stats.devices, stats.installs, stats.failures], [2, 1, 1]);
  assert.deepEqual(
    stats.series.map((row) => row.bucket),
    [23, 1].map((h) => ago(h).toISOString().slice(0, 13)),
  );

  const report = await analytics(db, dep, 1);
  assert.equal(
    report.daily.reduce((sum, d) => sum + d.failures, 0),
    1,
  );
  assert.equal(
    report.daily.reduce((sum, d) => sum + d.installs, 0),
    1,
  );
  assert.equal(Number(report.active[0].devices), 2);
  assert.equal(report.events.find((e) => e.type === 'running').devices, 2);

  const sample = await outcomes(db, deploymentId, [label], ago(24), now, { previous: ago(2) });
  assert.deepEqual(sample, [{ label, devices: 2, failed: 1, downloads: 0, fresh: 1 }]);
  const [watch] = await outcomes(db, deploymentId, [label], ago(24), now, {
    intervalMinutes: 120,
  });
  assert.equal(watch.observed, 1);
  const result = await recovery(db, deploymentId, { label, days: '1' });
  assert.deepEqual([result.total, result.affected, result.confirmed], [2, 1, 1]);
}
