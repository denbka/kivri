// All inputs are local estimates. Payload GB use decimal units for egress,
// while patch and block samples are entered in binary KiB.
export const sampleTraffic = {
  checks: 1000000,
  responseBytes: 1024,
  updates: 10000,
  patchPercent: 90,
  patchKiB: 16,
  fallbackPercent: 5,
  blocksKiB: 512,
};
export const costs = ['perGB', 'fixed', 'hours', 'perHour', 'setup'];
const fields = [...Object.keys(sampleTraffic), ...costs];

function number(name, value) {
  if (typeof value === 'string' && /^\d+(?:[.,]\d+)?$/.test(value.trim()))
    value = Number(value.trim().replace(',', '.'));
  if (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) return null;
  if (name.endsWith('Percent') && value > 100) return null;
  if ((name === 'checks' || name === 'updates') && !Number.isSafeInteger(value)) return null;
  return value;
}

export function estimate(input) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some((name) => !fields.includes(name))
  )
    return { error: 'profile' };
  const values = {};
  for (const name of fields) {
    if (costs.includes(name) && (input[name] === undefined || input[name] === '')) continue;
    const value = number(name, input[name]);
    if (value === null) return { error: name };
    values[name] = value;
  }
  const { checks, responseBytes, updates, patchPercent, patchKiB, blocksKiB, fallbackPercent } =
    values;
  if (updates > checks) return { error: 'updates' };
  if (checks && !responseBytes) return { error: 'responseBytes' };
  const attempts = (updates * patchPercent) / 100;
  const fallback = (attempts * fallbackPercent) / 100;
  const blocks = updates - attempts + fallback;
  if (attempts && !patchKiB) return { error: 'patchKiB' };
  if (blocks && !blocksKiB) return { error: 'blocksKiB' };

  const responsesGB = (checks * responseBytes) / 1e9;
  const patchesGB = (attempts * patchKiB * 1024) / 1e9;
  const blocksGB = (blocks * blocksKiB * 1024) / 1e9;
  const totalGB = responsesGB + patchesGB + blocksGB;
  const traffic = { responsesGB, patchesGB, blocksGB, totalGB };
  const missing = costs.filter((name) => values[name] === undefined);
  if (missing.length) return { traffic, missing };
  const monthly = totalGB * values.perGB + values.fixed + values.hours * values.perHour;
  return { traffic, costs: { monthly, firstYear: 12 * monthly + values.setup } };
}
