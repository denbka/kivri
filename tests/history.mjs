import test from 'node:test';
import assert from 'node:assert/strict';
import { isolated } from './fixtures/isolated.mjs';
import { releaseHistory } from '../infra/qa/release-history.mjs';

// E2E OFFER-01 OFFER-02 OFFER-03 OFFER-04 OFFER-05 OFFER-06 OFFER-07
test('find an eligible signed offer and inherit mandatory updates across long release histories', async (t) => {
  const sandbox = await isolated(t);
  const { db } = sandbox;
  const { resolve, releases, deploymentId } = await releaseHistory(sandbox, 98);
  const update = (where, data) =>
    db.release.updateMany({ where: { deploymentId, ...where }, data });
  const edit = (sequence, data) => update({ sequence }, data);
  const check = async (input, label, mandatory = false) => {
    const row = await resolve(input);
    if (!label) return assert.equal(row, null);
    assert.equal(row.label, label);
    assert.equal(row.isMandatory, mandatory);
    assert.equal(row.proof, releases[Number(label.slice(1)) - 1].proof);
  };
  await check({}, 'v98');
  await check({ sequence: 98 });
  await check({ sequence: 100 });
  await check({ packageHash: releases.at(-1).packageHash });
  await check({ moduleContract: '1.0.0' });

  await edit(2, { isMandatory: true, audience: '{"plan":["premium"]}' });
  const premium = { attributes: { plan: 'premium' } };
  await check({}, 'v98');
  await check(premium, 'v98', true);
  await check({ ...premium, sequence: 2 }, 'v98');
  await check({ ...premium, packageHash: releases[52].packageHash }, 'v98');

  await edit(2, { isDisabled: true });
  await check(premium, 'v98');
  await edit(2, { isDisabled: false, approval: 'pending' });
  await check(premium, 'v98');
  await edit(2, { approval: 'approved', proof: releases[1].proof + 'x' });
  await check(premium, 'v98');
  await edit(2, { proof: releases[1].proof });

  await update({ sequence: { gt: 50 } }, { audience: '{"plan":["internal"]}' });
  await check(premium, 'v50', true);
  await check({ attributes: { plan: 'internal' } }, 'v98');
  await edit(50, { isDisabled: true });
  await check(premium, 'v49', true);
  await check({ ...premium, packageHash: releases[49].packageHash });
  await check({ ...premium, sequence: 49 });
  await check({ appVersion: '2.0.0' });

  await edit(49, { isMandatory: true });
  await check({}, 'v49', true);
  await edit(49, { proof: releases[2].proof });
  await check({}, 'v48');
  await edit(48, { packageHash: 'f'.repeat(64) });
  await check({}, 'v47');
});
