import { pruneReach } from './reach';
import { pruneSamples } from '../device/experiments';
import { GuardState, evaluateRegression, snapshot, regression } from './guard';
import { outcomes } from './comparison';
import { ensure, object } from '../device/rules';
import { App, Deployment, Prisma } from '@prisma/client';
import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { checkDestinations, deliver } from './notifications';
import { assertScope, strictMode } from '../device/delivery';

export const steps = [1, 5, 25, 50, 100];

export function schedule(input: unknown) {
  ensure(object(input) && typeof input.enabled === 'boolean', 'Expected automation settings');
  const { intervalMinutes = 30, minDevices = 50, failurePercent = 2, enabled } = input;
  ensure(
    Number.isInteger(intervalMinutes) && intervalMinutes >= 1 && intervalMinutes <= 10080,
    'intervalMinutes must be 1..10080',
  );
  ensure(
    Number.isInteger(minDevices) && minDevices >= 1 && minDevices <= 1000000,
    'minDevices must be 1..1000000',
  );
  ensure(
    Number.isFinite(failurePercent) && failurePercent > 0 && failurePercent <= 100,
    'failurePercent must be >0 and <=100',
  );
  const stages = input.steps === undefined ? steps : input.steps;
  ensure(
    Array.isArray(stages) &&
      stages.length >= 2 &&
      stages.length <= 20 &&
      stages[stages.length - 1] === 100 &&
      stages.every((n, i) => Number.isInteger(n) && n > (i ? stages[i - 1] : 0)),
    'Expected 2..20 increasing percentages, ending at 100',
  );
  const { autoLimit } = input;
  ensure(
    autoLimit === undefined ||
      (Number.isInteger(autoLimit) && autoLimit >= stages[0] && autoLimit <= 100),
    'Automatic limit must cover the first stage and be at most 100',
  );
  return {
    // Device reports alone must never expand a plan without an explicit ceiling.
    autoLimit: (autoLimit ?? stages[0]) as number,
    steps: stages as number[],
    intervalMinutes,
    minDevices,
    failurePercent,
    enabled,
    regression: input.regression === undefined ? undefined : regression(input.regression),
  };
}

export function protectedByDefault(name: string) {
  // Only the two conventional staging names are unprotected by default.
  return !/^(stage|staging)$/i.test(name.trim());
}

export function withProtection<T extends Deployment>(d: T) {
  return { ...d, protected: d.protected ?? protectedByDefault(d.name) };
}

export async function requestReview(
  tx: Prisma.TransactionClient,
  id: string,
  actor: string,
  force = false,
) {
  const deployment = await tx.deployment.findUniqueOrThrow({ where: { id } });
  const pending = force || withProtection(deployment).protected;
  return { approval: pending ? 'pending' : 'none', requestedBy: actor, reviewedBy: null };
}

const proofFields = {
  sequence: true,
  packageHash: true,
  proof: true,
  runtime: true,
  appVersion: true,
  signingKeyId: true,
  signed: true,
} as const;

function deliveryPlatform(
  r: Prisma.ReleaseGetPayload<{ select: typeof proofFields }>,
  app: App,
  dep: string,
  now: Date,
) {
  if (!r.runtime)
    return !strictMode() &&
      (!app.signingPublicKey || (r.signed && r.signingKeyId === app.signingKeyId))
      ? 'legacy'
      : null;
  if (!r.signed || !r.proof || !r.signingKeyId) return null;
  const key =
    r.signingKeyId === app.signingKeyId
      ? app.signingPublicKey
      : r.signingKeyId === app.previousKeyId
        ? app.previousPublicKey
        : null;
  if (!key) return null;
  try {
    const scope = assertScope(
      r.proof,
      { ...app, signingPublicKey: key },
      dep,
      r.appVersion,
      r.runtime,
      r,
    );
    return scope.expires > now.getTime() / 1000 ? (scope.platform as string) : null;
  } catch {
    return null;
  }
}

const approved = { in: ['none', 'approved'] };
const workerFields = {
  id: true,
  deploymentId: true,
  label: true,
  revision: true,
  automation: true,
  stageStartedAt: true,
  guardState: true,
  rollout: true,
  releasedAt: true,
  ...proofFields,
} as const;
type Scheduled = Prisma.ReleaseGetPayload<{ select: typeof workerFields }>;

async function tick(tx: Prisma.TransactionClient, r: Scheduled, now: Date) {
  const { deploymentId, label, stageStartedAt } = r;
  if (!stageStartedAt || !r.automation || stageStartedAt > now || r.releasedAt > now) return;
  const plan = schedule(JSON.parse(r.automation));
  if (!plan.enabled) return;
  const prior = snapshot(r.guardState);
  // Distinctness covers the whole stage. A duplicate after an old report ages out
  // of the rolling sample must not count as a fresh device or first failure.
  const after =
    plan.regression && prior?.status === 'watching'
      ? new Date(
          Math.max(
            Date.parse(prior.since),
            now.getTime() - plan.regression.windowHours * 3600000 - 1,
          ),
        )
      : undefined;
  const [sample] = await outcomes(tx, deploymentId, [label], stageStartedAt, now, {
    previous: after,
    intervalMinutes: plan.intervalMinutes,
  });
  const devices = sample?.devices ?? 0;
  const failures = sample?.failed ?? 0;
  // Compare rates directly. Multiplying 8.8 by 375 rounds above 3300.
  const absolute =
    devices >= plan.minDevices && (100 * failures) / devices >= plan.failurePercent;
  if (!absolute && prior && Date.parse(prior.checkedAt ?? prior.since) > now.getTime()) return;
  const stage = plan.steps.indexOf(r.rollout ?? 100);
  const next = plan.steps[stage + 1];
  const due = stage >= 0 && !!next && (sample?.observed ?? 0) >= plan.minDevices;
  if (!absolute && !plan.regression && !due) return;

  const dep = await tx.deployment.findUnique({
    where: { id: deploymentId },
    select: { name: true, app: true },
  });
  if (!dep) return;
  let state: GuardState | null = null;
  let advance = false;
  if (!absolute) {
    // Rollback labels can point at older packages. Use deployment order, not package age.
    const peers = await tx.release.findMany({
      where: {
        deploymentId,
        runtime: r.runtime,
        approval: approved,
        isDisabled: false,
        id: { not: r.id },
        stoppedAt: null,
      },
      select: { ...proofFields, label: true, releasedAt: true },
    });
    const ordinal = Number(label.slice(1));
    const platform = deliveryPlatform(r, dep.app, dep.name, now);
    const samePlatform = (p: (typeof peers)[number]) =>
      platform !== null && deliveryPlatform(p, dep.app, dep.name, now) === platform;
    if (plan.regression) {
      const baseline = peers
        .filter(
          (p) =>
            Number(p.label.slice(1)) < ordinal &&
            p.appVersion === r.appVersion &&
            p.releasedAt <= now,
        )
        .sort((a, b) => Number(b.label.slice(1)) - Number(a.label.slice(1)))
        .find(samePlatform);
      state = await evaluateRegression(
        tx,
        { deploymentId, label, stageStartedAt },
        prior,
        sample,
        baseline?.label ?? null,
        plan.regression,
        plan.minDevices,
        now,
      );
    }
    advance =
      due &&
      (!state || state.status === 'healthy') &&
      platform !== null &&
      !peers.some((p) => Number(p.label.slice(1)) > ordinal && samePlatform(p));
  }
  // A control-plane confirmation only opens the next step. It cannot
  // override failure thresholds, the baseline, elapsed time or review.
  if (advance && next > plan.autoLimit) {
    const confirmation = await tx.event.findFirst({
      where: {
        deploymentId,
        subject: label,
        type: 'stageConfirmed',
        variant: String(r.revision),
        createdAt: { gte: new Date(Math.max(+stageStartedAt, +now - 15 * 60000)), lte: now },
      },
      select: { id: true },
    });
    advance = !!confirmation;
  }
  const stop = absolute || state?.status === 'stopped';
  const encoded = !advance && state ? JSON.stringify(state) : null;
  if (!stop && !advance && encoded === r.guardState) return;

  // Guard samples do not invalidate operator revisions. Compare the previous snapshot too,
  // so a late worker cannot overwrite another worker's watch or duplicate a transition.
  const changed = await tx.release.updateMany({
    where: {
      id: r.id,
      revision: r.revision,
      guardState: r.guardState,
      isDisabled: false,
      approval: approved,
    },
    data: {
      guardState: encoded,
      ...(stop || advance ? { revision: { increment: 1 } } : {}),
      ...(stop ? { isDisabled: true, stoppedAt: now } : {}),
      ...(advance ? { rollout: next, stageStartedAt: now } : {}),
    },
  });
  if (!changed.count) return;
  const boundary =
    state &&
    (prior?.status !== state.status ||
      prior?.baseline !== state.baseline ||
      prior.since !== state.since);
  if (!stop && !advance && !boundary) return;

  let detail: string;
  if (state?.status === 'stopped') {
    const reason = `regression +${Number(state.failurePp!.toPrecision(6))} pp vs ${state.baseline}`;
    detail = `${reason} (limit ${plan.regression!.maxFailurePp} pp, watched since ${prior!.since}, devices ${state.devices} vs ${state.baselineDevices})`;
    await tx.event.create({
      data: { deploymentId, subject: label, type: 'autoStop', variant: reason, createdAt: now },
    });
  } else if (absolute) {
    detail = `Absolute failure limit ${plan.failurePercent}% reached by ${failures}/${devices} devices`;
    await tx.event.create({
      data: {
        deploymentId,
        subject: label,
        type: 'autoStop',
        variant: `${failures}/${devices}`,
        createdAt: now,
      },
    });
  } else {
    const delta =
      state?.failurePp == null
        ? ''
        : `, delta ${Number(state.failurePp.toPrecision(6))} pp, limit ${plan.regression!.maxFailurePp} pp`;
    detail = state
      ? `regression ${state.status} (baseline ${state.baseline ?? 'none'}, devices ${state.devices} vs ${state.baselineDevices}${delta})`
      : '';
    if (advance) {
      detail = `Stage advanced to ${next}% ${detail}`.trim();
      await tx.event.create({
        data: {
          deploymentId,
          subject: label,
          type: 'stageAdvanced',
          variant: next + '%',
          createdAt: now,
        },
      });
    }
  }
  await tx.audit.create({
    data: {
      actor: 'automation',
      role: 'system',
      method: 'AUTO',
      status: 200,
      detail,
      createdAt: now,
      path: `/management/apps/${encodeURIComponent(dep.app.name)}/deployments/${encodeURIComponent(dep.name)}/release/${label}`,
    },
  });
}

export async function progress(db: PrismaService, now = new Date()) {
  const releases = await db.release.findMany({
    where: {
      isDisabled: false,
      approval: approved,
      automation: { not: null },
      stageStartedAt: { not: null },
    },
    select: workerFields,
  });
  for (const r of releases) {
    try {
      await db.$transaction((tx) => tick(tx, r, now), { isolationLevel: 'Serializable' });
    } catch (error) {
      // A concurrent edit or tick won. Re-read all inputs on the next scheduled pass.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034'))
        throw error;
    }
  }
}

@Injectable()
export class Automation implements OnModuleInit, OnModuleDestroy {
  constructor(private db: PrismaService) {}
  private timers: NodeJS.Timeout[] = [];

  private start(job: (db: PrismaService) => Promise<void>, ms: number) {
    let running = false;
    const timer = setInterval(async () => {
      if (running) return;
      running = true;
      try {
        await job(this.db);
      } catch {
        Logger.error(job.name + ' worker failed. Retrying on next tick.');
      } finally {
        running = false;
      }
    }, ms);
    this.timers.push(timer.unref());
  }

  onModuleInit() {
    checkDestinations();
    if (
      process.env.REQUIRE_SETTING_REVIEW !== undefined &&
      !['true', 'false'].includes(process.env.REQUIRE_SETTING_REVIEW)
    )
      throw new Error('REQUIRE_SETTING_REVIEW must be true or false');
    const ms = Number(process.env.AUTOMATION_INTERVAL_MS ?? 60000);
    if (!Number.isInteger(ms) || ms < 1000 || ms > 3600000)
      throw new Error('AUTOMATION_INTERVAL_MS must be 1000..3600000');
    if (
      process.env.PREVIEW_REACH_ENABLED &&
      !['true', 'false'].includes(process.env.PREVIEW_REACH_ENABLED)
    )
      throw new Error('PREVIEW_REACH_ENABLED must be true or false');
    this.start(pruneReach, 3600000);
    this.start(pruneSamples, 3600000);
    this.start(async (db) => {
      await db.oidcSession.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    }, 300000);
    this.start(progress, ms);
    this.start(deliver, ms);
  }

  onModuleDestroy() {
    this.timers.forEach((timer) => clearInterval(timer));
  }
}
