import assert from 'node:assert/strict';
import { createSandbox } from '../../scripts/sandbox.mjs';
import { historyFields, releaseView } from '../../server/dist/management/release-view.js';
import { releaseHistory } from './release-history.mjs';

// Compare only the Prisma read and the conversion to API objects. Both variants
// must return identical entries, including the signed scope and review metadata.
const sandbox = await createSandbox();
try {
  const count = 250;
  const { db } = sandbox;
  const { deploymentId } = await releaseHistory(sandbox, count);
  const where = { deploymentId };
  const orderBy = [{ releasedAt: 'desc' }, { id: 'desc' }];
  const deployment = await db.deployment.findUniqueOrThrow({ where: { id: deploymentId } });

  async function history(select) {
    const rows = await db.release.findMany({ where, orderBy, select });
    assert.equal(rows.length, count);
    assert.equal(Object.hasOwn(rows[0], 'manifest'), !select);
    return rows.map((row) => releaseView(row, deployment));
  }

  for (const extraBytes of [0, 64 * 1024]) {
    if (extraBytes) {
      // JSON permits trailing whitespace. Keep the signed content unchanged
      // while simulating the read cost of a long list of blocks.
      const padding = ' '.repeat(extraBytes);
      await db.$executeRaw`UPDATE "Release" SET manifest = manifest || ${padding}
        WHERE "deploymentId" = ${deploymentId}`;
    }
    const expected = await history(undefined);
    assert.deepEqual(await history(historyFields), expected);
    const times = { all: [], selected: [] };
    const runs = 40;
    for (let i = 0; i < runs + 4; i++) {
      for (const name of i % 2 ? ['all', 'selected'] : ['selected', 'all']) {
        const start = performance.now();
        const actual = await history(name === 'selected' ? historyFields : undefined);
        const ms = performance.now() - start;
        if (i >= 4) times[name].push(ms);
        assert.deepEqual(actual, expected);
      }
    }
    for (const [query, samples] of Object.entries(times)) {
      samples.sort((a, b) => a - b);
      const ms = (q) => Number(samples[Math.ceil(q * runs) - 1].toFixed(2));
      console.log(
        JSON.stringify({ count, extraBytes, query, runs, p50Ms: ms(0.5), p95Ms: ms(0.95) }),
      );
    }
  }
} finally {
  await sandbox.close();
}
