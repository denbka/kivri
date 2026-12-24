import type { Platform, PreviewMetadata, Release, ReleasePatch } from '../api';
import {
  actor,
  app,
  approved,
  check,
  copy,
  date,
  env,
  id,
  live,
  record,
  release,
  track,
  type Client,
  type Environment,
} from './state';
import { composition } from './modules';

export function makeRelease(
  e: Environment,
  platform: Platform,
  n: number,
  description: string,
): Release {
  const signing = app(e.app).signing;
  return {
    label: 'v' + n,
    appVersion: '4.8.0',
    runtime: signing.enabled ? platform + '-48' : null,
    packageHash: id(),
    blobId: id(),
    blobSha256: id(),
    size: 4534960 + 741 * n,
    signed: signing.enabled,
    signingKeyId: signing.keyId,
    proof: signing.enabled ? 'demo-only' : null,
    approval: e.dep.protected ? 'pending' : 'none',
    submittedBy: actor.id,
    requestedBy: actor.id,
    reviewedBy: null,
    revision: 1,
    automation: null,
    guardState: null,
    stageStartedAt: null,
    stoppedAt: null,
    audience: null,
    scope: signing.enabled
      ? {
          platform,
          sequence: n,
          expires: Math.floor(Date.now() / 1000) + 2592000,
          deployments: app(e.app).environments.map((d) => d.dep.name),
        }
      : null,
    description,
    isMandatory: false,
    isDisabled: false,
    rollout: 100,
    releaseMethod: 'Upload',
    originalLabel: null,
    originalDeployment: null,
    releasedAt: date(),
    deployment: e.dep.name,
  };
}

function next(e: Environment, description: string) {
  const platform = app(e.app).membership?.platform ?? 'ios';
  return makeRelease(e, platform, e.history.length + 1, description);
}

export function sampleRelease(a: string, d: string, description: string) {
  const e = env(a, d);
  const r = next(e, description);
  return {
    appVersion: r.appVersion,
    description,
    rollout: 10,
    runtime: e.plan?.runtime ?? r.runtime,
    platform: r.scope?.platform,
    sequence: r.scope?.sequence,
    packageHash: r.packageHash,
    proof: r.proof,
  };
}

function validate(m: PreviewMetadata & ReleasePatch) {
  if (typeof m.appVersion !== 'string' || !m.appVersion.trim()) return 'Invalid appVersion';
  if (m.rollout != null && (!Number.isInteger(m.rollout) || m.rollout < 1 || m.rollout > 100))
    return 'Invalid enabled or rollout';
  if (m.description != null && typeof m.description !== 'string') return 'Invalid description';
  if (m.isDisabled != null && typeof m.isDisabled !== 'boolean') return 'Invalid isDisabled';
  if (m.runtime != null && typeof m.runtime !== 'string') return 'Invalid runtime';
  if (m.packageHash != null && typeof m.packageHash !== 'string') return 'Invalid package hash';
  if (
    m.audience != null &&
    (typeof m.audience !== 'object' ||
      Array.isArray(m.audience) ||
      !Object.values(m.audience).every(Array.isArray))
  )
    return 'Bad Request';
}

function options(r: Release, p: ReleasePatch) {
  if (p.rollout !== undefined) r.rollout = p.rollout;
  if (p.audience !== undefined) r.audience = p.audience;
  r.appVersion = p.appVersion ?? r.appVersion;
  r.isDisabled = p.isDisabled ?? r.isDisabled;
  r.isMandatory = p.isMandatory ?? r.isMandatory;
  r.description = p.description ?? r.description;
}

function publish(e: Environment, r: Release) {
  e.history.unshift(r);
  record(e, r.releaseMethod, r.label, (r.rollout ?? 100) + '%');
  return copy(r);
}

function planned(e: Environment, runtime?: string) {
  if (!e.plan || e.plan.runtime !== runtime) return;
  const t = track(e, e.plan.runtime);
  check(!t.pending);
  return composition(t, e.plan.versions);
}

function advance(e: Environment, r: Release) {
  const step = r.automation?.steps.find((s) => s > (r.rollout ?? 100));
  check(step && live(r));
  r.rollout = step;
  r.revision++;
  r.stageStartedAt = date();
  record(e, 'stageAdvanced', r.label, step + '%');
}

export function canSimulateLaunch(app: string, r: Release) {
  const e = env(app, r.deployment);
  return (
    !!e.launches &&
    e.history[0]?.label === r.label &&
    live(r) &&
    !e.launches.some((x) => x.label === r.label)
  );
}

export function simulateLaunch(app: string, r: Release) {
  const e = env(app, r.deployment);
  const current = release(e, r.label);
  check(e.launches && canSimulateLaunch(app, current));
  e.launches.push({ label: current.label, ready: date() });
}

export function simulateStage(a: string, d: string, label: string) {
  const e = env(a, d);
  const r = release(e, label);
  const step = r.automation?.steps.find((s) => s > (r.rollout ?? 100));
  check(step && step <= (r.automation?.autoLimit ?? r.automation?.steps[0] ?? 1));
  advance(e, r);
}

export const releases = {
  history: async (a, d) => copy(env(a, d).history),
  preview: async (a, d, m) => {
    const e = env(a, d);
    const error = validate(m);
    check(!error, error);
    const rollout = m.rollout ?? 100;
    const compatible = Math.round(e.devices * 0.94);
    const graph = planned(e, m.runtime);
    return {
      ok: true,
      errors: [],
      warnings: [],
      nextLabel: 'v' + (e.history.length + 1),
      rollout,
      composition: graph,
      signature: 'unchecked',
      signingKeyId: app(a).signing.keyId,
      requiresApproval: e.dep.protected || !!graph,
      reach: {
        days: 30,
        observed: e.devices,
        compatible,
        estimated: m.audience ? null : Math.round((compatible * rollout) / 100),
        targeted: !!m.audience,
      },
    };
  },
  upload: async (a, d, form) => {
    const e = env(a, d);
    const meta = JSON.parse(String(form.get('packageInfo'))) as PreviewMetadata & ReleasePatch;
    const error = validate(meta);
    check(!error, error);
    const r = next(e, '');
    options(r, meta);
    r.runtime = meta.runtime ?? r.runtime;
    r.packageHash = meta.packageHash ?? r.packageHash;
    r.composition = planned(e, meta.runtime);
    if (r.composition) {
      r.approval = 'pending';
      track(e, r.runtime!).pending = r.label;
      e.plan = undefined;
    }
    return publish(e, r);
  },
  promote: async (a, from, to, patch = {}) => {
    const src = env(a, from).history[0];
    check(
      src &&
        approved(src) &&
        src.label === patch.expectedLabel &&
        src.packageHash === patch.expectedHash,
      'Source release is not approved',
    );
    const e = env(a, to);
    const r = next(e, src.description ?? '');
    Object.assign(r, {
      appVersion: src.appVersion,
      runtime: src.runtime,
      scope: src.scope,
      packageHash: src.packageHash,
      blobSha256: src.blobSha256,
      blobId: src.blobId,
      size: src.size,
      originalLabel: src.label,
      originalDeployment: from,
      releaseMethod: 'Promote',
    });
    options(r, patch);
    return publish(e, r);
  },
  rollback: async (a, d, target, _proof, expectedLabel) => {
    const e = env(a, d);
    check(
      !expectedLabel || e.history[0]?.label === expectedLabel,
      'Release changed, refresh history',
    );
    const src = release(e, target ?? '');
    check(approved(src) && !src.composition, 'Target release is not approved');
    const r = next(e, '↩ ' + src.label + ' · ' + src.description);
    Object.assign(r, {
      appVersion: src.appVersion,
      runtime: src.runtime,
      packageHash: src.packageHash,
      blobId: src.blobId,
      blobSha256: src.blobSha256,
      size: src.size,
      originalLabel: src.label,
      isMandatory: true,
      releaseMethod: 'Rollback',
    });
    return publish(e, r);
  },
  patchRelease: async (a, d, label, patch) => {
    const e = env(a, d);
    const r = release(e, label);
    check(patch.revision === undefined || patch.revision === r.revision);
    options(r, patch);
    if (patch.automation !== undefined) {
      r.automation = patch.automation;
      r.stageStartedAt = patch.automation ? date() : null;
      if (patch.automation) r.rollout = patch.automation.steps[0];
    }
    if ((e.dep.protected || r.composition) && patch.isDisabled !== true) {
      r.approval = 'pending';
      r.requestedBy = actor.id;
      r.reviewedBy = null;
    }
    r.revision++;
    record(e, 'releaseEdited', label, r.isDisabled ? 'off' : (r.rollout ?? 100) + '%');
    return copy(r);
  },
  review: async (a, d, label, revision, decision) => {
    const e = env(a, d);
    const r = release(e, label);
    check(r.approval === 'pending' && r.revision === revision, 'Release already reviewed');
    check(![r.submittedBy, r.requestedBy].includes(actor.id), 'Forbidden');
    const c = r.composition;
    if (c) {
      const t = track(e, r.runtime!);
      if (decision === 'approve') {
        check(
          c.requiredTeams.every((team) => c.approvals.some((x) => x.team === team)),
          'Forbidden',
        );
        t.current = c;
        t.label = label;
        t.head++;
      }
      t.pending = null;
    }
    r.approval = decision === 'approve' ? 'approved' : 'rejected';
    r.reviewedBy = actor.id;
    r.revision++;
    record(e, decision === 'approve' ? 'approved' : 'rejectedReview', label, actor.id);
    return copy(r);
  },
  confirmStage: async (a, d, item) => {
    const e = env(a, d);
    const r = release(e, item.label);
    check(
      item.revision === r.revision && ![r.submittedBy, r.requestedBy].includes(actor.id),
      'Forbidden',
    );
    record(e, 'stageConfirmed', r.label);
    advance(e, r);
  },
} satisfies Partial<Client>;
