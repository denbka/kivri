import { Prisma } from '@prisma/client';
import { ensure, object } from '../device/rules';
import { outcomes, Counts } from './comparison';

export function regression(input: unknown) {
  ensure(object(input), 'Expected regression settings');
  const { maxFailurePp = 2, sustainMinutes = 15, windowHours = 24 } = input;
  ensure(
    Number.isFinite(maxFailurePp) && maxFailurePp > 0 && maxFailurePp <= 100,
    'maxFailurePp must be >0 and <=100',
  );
  ensure(
    Number.isInteger(sustainMinutes) && sustainMinutes >= 1 && sustainMinutes <= 1440,
    'sustainMinutes must be 1..1440',
  );
  ensure(
    Number.isInteger(windowHours) && windowHours >= 1 && windowHours <= 720,
    'windowHours must be 1..720',
  );
  return { maxFailurePp, sustainMinutes, windowHours };
}

type Rule = ReturnType<typeof regression>;
export type GuardState = {
  status: 'healthy' | 'no_baseline' | 'low_sample' | 'watching' | 'stopped';
  baseline: string | null;
  devices: number;
  baselineDevices: number;
  failurePp: number | null;
  since: string;
};

// Keep the most recent check separate from the start of a continuous watch.
// A worker outage longer than the observation window must restart the timer.
type Snapshot = GuardState & { checkedAt?: string };

export function snapshot(value: string | null): Snapshot | null {
  return value ? JSON.parse(value) : null;
}

export function guardState(value: string | null): GuardState | null {
  const saved = snapshot(value);
  if (!saved) return null;
  const { checkedAt, ...state } = saved;
  return state;
}

export async function evaluateRegression(
  db: Prisma.TransactionClient,
  release: { deploymentId: string; label: string; stageStartedAt: Date },
  prior: Snapshot | null,
  stage: Counts | undefined,
  baseline: string | null,
  rule: Rule,
  minDevices: number,
  now: Date,
): Promise<Snapshot> {
  const { deploymentId, label, stageStartedAt } = release;
  const from = new Date(now.getTime() - rule.windowHours * 3600000);
  const continuous =
    prior?.status !== 'watching' || Date.parse(prior.checkedAt ?? prior.since) >= from.getTime();
  // A stage can outlive the rolling window. Keep its absolute stop independent.
  const current =
    from > stageStartedAt ? (await outcomes(db, deploymentId, [label], from, now))[0] : stage;
  const reference = baseline
    ? (await outcomes(db, deploymentId, [baseline], from, now))[0]
    : undefined;
  const devices = current?.devices ?? 0;
  const baselineDevices = reference?.devices ?? 0;
  let failurePp: number | null = null;
  let status: GuardState['status'] = baseline ? 'low_sample' : 'no_baseline';
  if (current && reference && devices >= minDevices && baselineDevices >= minDevices) {
    // Compare the unrounded difference. Subtract counts before dividing at exact boundaries.
    failurePp =
      (100 * (current.failed * baselineDevices - reference.failed * devices)) /
      (devices * baselineDevices);
    status = failurePp >= rule.maxFailurePp ? 'watching' : 'healthy';
    if (
      status === 'watching' &&
      continuous &&
      prior?.status === 'watching' &&
      baseline === prior.baseline &&
      now.getTime() - Date.parse(prior.since) >= rule.sustainMinutes * 60000 &&
      stage?.fresh
    )
      status = 'stopped';
  }
  const since =
    continuous && prior?.status === status && prior.baseline === baseline
      ? prior.since
      : now.toISOString();
  return {
    status,
    baseline,
    devices,
    baselineDevices,
    failurePp,
    since,
    ...(status === 'watching' ? { checkedAt: now.toISOString() } : {}),
  };
}
