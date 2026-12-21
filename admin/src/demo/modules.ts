import type { Artifact, Composition, Inventory, ModulePolicy } from '../delivery';
import {
  actor,
  check,
  copy,
  date,
  env,
  id,
  publicKey,
  record,
  release,
  requireItem,
  track,
  type Client,
  type Environment,
} from './state';

function artifact(name: string, version: string, publisher: string): Artifact {
  return {
    id: id(),
    name,
    version,
    actor: publisher,
    hash: id(),
    proof: 'demo-only',
    keyId: 'demo-' + name,
    size: 0,
    createdAt: date(),
    requires: { host: '^1.0.0' },
  };
}

function registry(runtime: string, config: ModulePolicy): Inventory {
  return {
    runtime,
    config,
    head: 0,
    revision: 1,
    current: null,
    next: null,
    artifacts: [],
    label: null,
    pending: null,
  };
}

export function composition(t: Inventory, versions: Record<string, string>): Composition {
  const { mode, contract, hostTeam } = t.config;
  const modules = Object.entries(versions).map(([name, version]) => {
    const item = requireItem(t.artifacts.find((x) => x.name === name && x.version === version));
    return {
      name,
      version,
      hash: item.hash,
      publisher: item.actor,
      team: t.config.modules[name].team,
      requires: item.requires,
    };
  });
  const prior = t.current;
  const names = new Set([...Object.keys(versions), ...(prior?.modules.map((m) => m.name) ?? [])]);
  const changed = [...names].filter(
    (n) => prior?.modules.find((m) => m.name === n)?.version !== versions[n],
  );
  const requiredTeams = [
    ...new Set(
      [...modules, ...(prior?.modules ?? [])]
        .filter((m) => changed.includes(m.name))
        .map((m) => m.team),
    ),
  ];
  return {
    mode,
    contract,
    hostTeam,
    modules,
    changed,
    requiredTeams,
    approvals: [],
    base: t.head,
    hostHash: 'demo-host',
    policyRevision: t.revision,
    policyHash: 'demo-policy-' + t.revision,
    previous:
      prior && t.label
        ? {
            label: t.label,
            hostTeam: prior.hostTeam,
            hostHash: prior.hostHash,
            policyHash: prior.policyHash,
            modules: prior.modules,
          }
        : undefined,
  };
}

export function seedTrack(e: Environment, platform: ModulePolicy['platform']) {
  const t = registry(platform + '-modules-8', {
    platform,
    mode: 'bundle',
    contract: '1.0.0',
    hostTeam: 'mobile',
    modules: { payments: { team: 'payments', publicKey }, cards: { team: 'cards', publicKey } },
  });
  e.tracks.push(t);
  for (const name of Object.keys(t.config.modules)) {
    for (const version of ['1.2.0', '1.1.0', '1.0.0'])
      t.artifacts.push(artifact(name, version, 'ci-' + name));
  }
  for (const r of e.history.slice(-2).reverse()) {
    const graph = composition(t, { payments: '1.0.0', cards: t.head ? '1.1.0' : '1.0.0' });
    graph.approvals = graph.requiredTeams.map((team) => ({ team, actor: 'owner-' + team }));
    r.composition = t.current = graph;
    r.runtime = t.runtime;
    t.head++;
    t.label = r.label;
  }
}

export function sampleArtifact(t: Inventory, name: string) {
  const form = new FormData();
  const version = '2.0.' + t.artifacts.filter((a) => a.name === name).length;
  form.set('version', version);
  return { form, version, hash: 'demo-' + name + '-' + version };
}

export const modules = {
  moduleTracks: async (a, d) =>
    env(a, d).tracks.map(({ runtime, revision, head, pending, config }) => ({
      runtime,
      revision,
      head,
      pending,
      mode: config.mode,
      platform: config.platform,
      contract: config.contract,
    })),
  inventory: async (a, d, r) => copy(track(env(a, d), r)),
  modulePolicy: async (a, d, r, config, revision) => {
    const e = env(a, d);
    let t = e.tracks.find((t) => t.runtime === r);
    check((t?.revision ?? 0) === revision && !t?.pending);
    if (t) {
      t.config = copy(config);
      t.revision++;
    } else {
      t = registry(r, copy(config));
      e.tracks.push(t);
    }
    e.plan = undefined;
    record(e, 'policy', r);
    return copy(t);
  },
  publishModule: async (a, d, r, name, form) => {
    const t = track(env(a, d), r);
    const item = artifact(name, String(form.get('version')), actor.id);
    check(!t.artifacts.some((i) => i.name === name && i.version === item.version));
    t.artifacts.unshift(item);
    record(env(a, d), 'Upload', name, item.version);
    return copy(item);
  },
  moduleFile: async (a, d, r, item) =>
    copy(requireItem(track(env(a, d), r).artifacts.find((i) => i.id === item.id))),
  modulePlan: async (a, d, current, versions) => {
    const e = env(a, d);
    const t = track(e, current.runtime);
    check(t.head === current.head && t.revision === current.revision && !t.pending);
    const graph = composition(t, versions);
    e.plan = { runtime: t.runtime, versions: copy(versions) };
    return {
      app: a,
      deployment: d,
      runtime: t.runtime,
      base: t.head,
      policyRevision: t.revision,
      policyHash: graph.policyHash,
      modules: Object.fromEntries(
        graph.modules.map((m) => [
          m.name,
          { version: m.version, hash: m.hash, proofHash: 'demo-only' },
        ]),
      ),
    };
  },
  ownerReview: async (a, d, r, item, team, decision) => {
    const e = env(a, d);
    const t = track(e, r);
    const candidate = release(e, item.label);
    const graph = requireItem(candidate.composition ?? undefined);
    check(
      t.pending === item.label &&
        candidate.revision === item.revision &&
        actor.scope?.teams?.includes(team) &&
        graph.requiredTeams.includes(team) &&
        !graph.approvals.some((x) => x.team === team),
      'Forbidden',
    );
    if (decision === 'approve') graph.approvals.push({ team, actor: actor.id });
    else {
      graph.rejectedTeam = team;
      candidate.approval = 'rejected';
      t.pending = null;
    }
    record(e, decision === 'approve' ? 'ownerApproved' : 'ownerRejected', item.label, team);
    return { revision: ++candidate.revision };
  },
} satisfies Partial<Client>;
