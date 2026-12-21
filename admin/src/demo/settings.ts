import type { Setting, SettingInput } from '../api';
import type { Change } from '../delivery';
import {
  actor,
  check,
  copy,
  date,
  env,
  id,
  record,
  requireItem,
  type Client,
  type Environment,
} from './state';

function snapshot(s: SettingInput, revision: number): Setting {
  const remaining = s.expiresAt ? Date.parse(s.expiresAt) - Date.now() : Infinity;
  const status = s.archived
    ? 'archived'
    : remaining <= 0
      ? 'expired'
      : !s.enabled
        ? 'disabled'
        : 'active';
  return {
    ...s,
    revision,
    updatedAt: date(),
    lifecycle: {
      status,
      stale: false,
      dueSoon: remaining > 0 && remaining < 7 * 86400000,
      lastExposureAt: status === 'active' ? date(4) : null,
    },
  };
}

export function seedSettings(e: Environment) {
  const flag: SettingInput = {
    kind: 'flag',
    key: 'instantTransfer',
    enabled: true,
    value: true,
    fallback: false,
    rollout: 50,
    owner: 'payments',
    appVersion: '*',
    description: 'Fast checkout',
    expiresAt: null,
    archived: false,
    audience: null,
    experiment: { goal: 'transferComplete', minDevices: 100 },
  };
  e.settings = [
    snapshot(flag, 3),
    snapshot(
      {
        ...flag,
        kind: 'config',
        key: 'transferLimits',
        rollout: 100,
        experiment: null,
        description: 'EUR',
        value: { daily: 5000 },
        fallback: { daily: 1000 },
        owner: 'risk',
      },
      2,
    ),
    snapshot(
      {
        ...flag,
        key: 'qrScanner',
        experiment: null,
        description: 'QR v2',
        rollout: 25,
        expiresAt: date(-4320),
        audience: { tier: ['pro'] },
      },
      1,
    ),
  ];
  e.changes = [
    {
      id: id(),
      key: flag.key,
      revision: 3,
      author: 'Morgan',
      reviewer: 'Sam',
      status: 'approved',
      before: { ...flag, rollout: 10 },
      after: flag,
      createdAt: date(1600),
      decidedAt: date(1500),
    },
  ];
}

function apply(e: Environment, c: Change) {
  for (const other of e.changes) {
    if (other.key === c.key && other.status === 'pending') other.status = 'superseded';
  }
  e.settings = e.settings.filter((s) => s.key !== c.key);
  if (c.after) e.settings.unshift(snapshot(c.after, c.revision));
  const type =
    c.status === 'disabled'
      ? 'settingDisabled'
      : c.reviewer
        ? 'settingApproved'
        : c.after
          ? 'settingSaved'
          : 'settingDeleted';
  record(e, type, c.key, '', c.id);
}

function change(
  e: Environment,
  key: string,
  revision: number,
  after: SettingInput | null,
  review = false,
  disable = false,
) {
  const previous = e.settings.find((s) => s.key === key);
  check(
    (previous?.revision ?? 0) === revision,
    'This setting changed. Check the latest revision before trying again.',
  );
  const pending = !disable && (review || e.review.enabled);
  const c: Change = {
    id: id(),
    key,
    revision: (e.changes.find((row) => row.key === key)?.revision ?? revision) + 1,
    before: previous ?? null,
    after,
    author: actor.id,
    reviewer: null,
    createdAt: date(),
    decidedAt: pending ? null : date(),
    status: pending ? 'pending' : disable ? 'disabled' : 'approved',
  };
  e.changes.unshift(c);
  if (pending) record(e, 'settingProposed', key, '', c.id);
  else apply(e, c);
  return copy(!pending && after ? e.settings[0] : c);
}

export const settings = {
  settings: async (a, d) => copy(env(a, d).settings),
  settingReview: async (a, d) => copy(env(a, d).review),
  setSettingReview: async (a, d, enabled) => {
    const e = env(a, d);
    if (!enabled) {
      for (const c of e.changes) if (c.status === 'pending') c.status = 'superseded';
    }
    e.review.enabled = enabled;
    record(e, enabled ? 'settingReviewEnabled' : 'settingReviewDisabled', d);
    return copy(e.review);
  },
  settingChanges: async (a, d, status, key, before) => {
    const rows = env(a, d).changes.filter(
      (c) => (!status || c.status === status) && (!key || c.key.includes(key)),
    );
    const start = before ? rows.findIndex((c) => c.id === before) + 1 : 0;
    const items = rows.slice(start, start + 25);
    return { items: copy(items), next: rows[start + 25] ? items.at(-1)!.id : null };
  },
  settingChange: async (a, d, c) =>
    copy(requireItem(env(a, d).changes.find((row) => row.id === c))),
  save: async (a, d, s, review) => change(env(a, d), s.key, s.revision ?? 0, s, review),
  remove: async (a, d, key, revision, review) => change(env(a, d), key, revision, null, review),
  disableSetting: async (a, d, s) => {
    const e = env(a, d);
    change(e, s.key, s.revision, { ...s, enabled: false }, false, true);
    return copy(e.settings[0]);
  },
  restoreSetting: async (a, d, c, side, revision, review) =>
    change(env(a, d), c.key, revision, c[side], review),
  reviewSetting: async (a, d, item, decision) => {
    const e = env(a, d);
    const c = requireItem(e.changes.find((c) => c.id === item.id));
    check(
      c.status === 'pending' && c.author !== actor.id && c.revision === item.revision,
      'Forbidden',
    );
    c.reviewer = actor.id;
    c.decidedAt = date();
    c.status = decision === 'approve' ? 'approved' : 'rejected';
    if (c.status === 'approved') apply(e, c);
    else record(e, 'settingRejected', c.key, '', c.id);
    return copy(c);
  },
  experiment: async (a, d, key) => {
    const e = env(a, d);
    const s = requireItem(e.settings.find((s) => s.key === key));
    const { goal, minDevices } = requireItem(s.experiment ?? undefined);
    const n = s.enabled && !s.archived ? e.devices : 0;
    const count = Math.round((n * s.rollout) / 100);
    const ready = Math.min(count, n - count) >= minDevices;
    const side = (devices: number, rate: number) => ({
      devices,
      rate: ready ? rate : null,
      conversions: ready ? Math.round((devices * rate) / 100) : null,
    });
    return {
      key,
      revision: s.revision,
      experimentRevision: s.revision,
      goal,
      minDevices,
      days: 30,
      status: ready ? 'ready' : 'collecting',
      value: side(count, 78),
      fallback: side(n - count, 72),
      deltaPp: ready ? 6 : null,
    };
  },
} satisfies Partial<Client>;
