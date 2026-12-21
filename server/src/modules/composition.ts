import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { ModuleTrack, Prisma, Release } from '@prisma/client';
import { isUtf8 } from 'node:buffer';
import { ensure, object } from '../device/rules';
import { PackageArchive, isHashIgnored, sha256Hex } from '../packages/hash.util';
import {
  artifactName,
  Config,
  dependencies,
  graphName,
  ModuleSpec,
  policyHash,
  sha,
  verifyArtifact,
} from './catalog';

type DB = Prisma.TransactionClient;
export type Component = Omit<ModuleSpec, 'publicKey' | 'proof'> & {
  team: string;
  publisher: string;
};
export type Composition = {
  mode: Config['mode'];
  contract: string;
  policyRevision: number;
  policyHash: string;
  base: number;
  hostHash: string;
  hostTeam: string;
  modules: Component[];
  changed: string[];
  requiredTeams: string[];
  approvals: { team: string; actor: string }[];
  rejectedTeam?: string;
  previous?: {
    label: string;
    hostTeam: string;
    hostHash: string;
    policyHash: string;
    modules: Pick<Component, 'name' | 'version' | 'hash' | 'team'>[];
  };
  // A later review may concern rollout metadata only. Installed clients still
  // report against the same immutable, previously accepted code.
  firstApprovedAt?: string;
};

export const trackWhere = (deploymentId: string, runtime: string) => ({
  deploymentId_runtime: { deploymentId, runtime },
});

function conflict(ok: unknown, message: string): asserts ok {
  if (!ok) throw new ConflictException(message);
}

export async function assertPlainRelease(db: DB, deploymentId: string, source: Release) {
  if (!source.runtime) return;
  const track = await db.moduleTrack.findUnique({
    where: trackWhere(deploymentId, source.runtime),
  });
  conflict(
    !track && !source.composition,
    'Compose a new signed release for the target module policy',
  );
}

// Preview sends the graph and ordered file digests, never module source. The
// signature for the whole archive also authenticates this compact inventory.
function checkHost(
  manifest: unknown,
  hash: string,
  graph: string,
  policy: Config,
  items: ModuleSpec[],
) {
  ensure(Array.isArray(manifest) && manifest.length <= 10000, 'Invalid file inventory');
  const files = new Map<string, string>();
  const names = new Set<string>();
  const hostFiles: string[] = [];
  const sources = new Map(items.map((item) => [artifactName(item.name), item.hash]));
  for (const entry of manifest) {
    ensure(typeof entry === 'string' && entry.length <= 565, 'Invalid manifest entry');
    const [path, digest, ...rest] = entry.split(':');
    ensure(
      !rest.length &&
        /^CodePush\/[A-Za-z0-9._@+ /-]+$/.test(path) &&
        sha(digest) &&
        !isHashIgnored(path) &&
        !names.has(path.toLowerCase()) &&
        path.split('/').every((part) => part && part !== '.' && part !== '..'),
      'Invalid package file',
    );
    names.add(path.toLowerCase());
    files.set(path, digest);
    if (path === graphName) continue;
    if (path.toLowerCase().startsWith('codepush/modules/')) {
      ensure(
        policy.mode === 'split' && sources.get(path) === digest,
        'Unexpected or modified module file',
      );
      continue;
    }
    ensure(path.toLowerCase() !== 'codepush/now.launch.js', 'Reserved launch file');
    hostFiles.push(entry);
  }
  ensure(
    files.get(graphName) === sha256Hex(graph) &&
      sha256Hex(JSON.stringify([...manifest].sort())) === hash,
    'Module inventory differs from the signed package',
  );
  ensure(
    files.has(
      'CodePush/' + (policy.platform === 'ios' ? 'main.jsbundle' : 'index.android.bundle'),
    ),
    'Missing host bundle',
  );
  if (policy.mode === 'split')
    for (const [path, digest] of sources)
      ensure(files.get(path) === digest, 'Missing or changed module ' + path);
  return sha256Hex(JSON.stringify(hostFiles.sort()));
}

async function current(db: DB, track: ModuleTrack) {
  if (!track.head) return null;
  const { deploymentId, runtime, head } = track;
  const row = await db.release.findFirst({ where: { deploymentId, runtime, sequence: head } });
  conflict(row, 'Missing baseline release');
  return row;
}

export async function prepareComposition(
  db: DB,
  archive: PackageArchive,
  app: string,
  deploymentId: string,
  runtime: string | undefined,
  proof?: string,
): Promise<Composition | null> {
  const track = runtime
    ? await db.moduleTrack.findUnique({ where: trackWhere(deploymentId, runtime) })
    : null;
  const entry = archive.files.get(graphName)?.content;
  if (!track) {
    ensure(!entry, 'Set up a module policy for this runtime first');
    return null;
  }
  ensure(
    proof && entry && entry.length > 0 && entry.length <= 512 * 1024,
    'A signed composition is required for this runtime',
  );
  const policy: Config = JSON.parse(track.config);
  if (policy.mode === 'split') {
    const host = archive.files.get(
      'CodePush/' + (policy.platform === 'ios' ? 'main.jsbundle' : 'index.android.bundle'),
    )?.content;
    ensure(
      host &&
        host.length > 0 &&
        host.length <= 32 * 1024 * 1024 &&
        isUtf8(host) &&
        !host.includes(0),
      'Split delivery requires a UTF-8 JS host up to 32 MiB',
    );
    let total = host.length;
    for (const [name, file] of archive.files)
      if (name.startsWith('CodePush/modules/')) total += file.content.length;
    ensure(
      total <= 48 * 1024 * 1024 - 128 * 1024,
      'Combined source exceeds the launch size limit',
    );
  }
  return checkComposition(db, track, app, proof, {
    graph: entry.toString('utf8'),
    manifest: archive.manifest,
  });
}

export async function checkComposition(
  db: DB,
  track: ModuleTrack,
  app: string,
  proof: string,
  plan: unknown,
): Promise<Composition> {
  const { runtime } = track;
  const policy: Config = JSON.parse(track.config);
  const { ota: scope, contentHash } = JSON.parse(
    Buffer.from(proof.split('.')[1], 'base64url').toString(),
  );
  ensure(scope.platform === policy.platform, 'Wrong platform for module policy');
  ensure(
    scope.modulePolicyHash === policyHash(policy),
    'Signed module policy differs from the active policy',
  );
  ensure(
    object(plan) && typeof plan.graph === 'string' && Buffer.byteLength(plan.graph) <= 512 * 1024,
    'A signed composition is required for this runtime',
  );
  let graph: any;
  try {
    graph = JSON.parse(plan.graph);
  } catch {
    ensure(false, 'Invalid composition JSON');
  }
  ensure(
    object(graph) &&
      graph.format === 'now-composition' &&
      graph.mode === policy.mode &&
      graph.contract === policy.contract &&
      Array.isArray(graph.modules) &&
      graph.modules.length <= 32,
    'Incompatible module graph',
  );
  conflict(
    graph.base === track.head && graph.policyRevision === track.revision && !track.pending,
    'Refresh the approved composition and policy before signing',
  );
  const previous = await current(db, track);
  conflict(
    !previous ||
      previous.isDisabled ||
      (previous.approval !== 'pending' && (previous.rollout ?? 100) === 100),
    'Finish or pause the current rollout before starting another',
  );

  let last = '';
  const items = graph.modules.map((item: any) => {
    ensure(
      object(item) && typeof item.name === 'string' && item.name > last,
      'Modules must be unique and sorted',
    );
    last = item.name;
    const verified = verifyArtifact(policy, app, runtime, item.name, item.proof);
    ensure(
      verified.hash === item.hash &&
        verified.version === item.version &&
        verified.publicKey === item.publicKey,
      'Untrusted module descriptor',
    );
    return verified;
  });
  dependencies(items);
  const hostHash = checkHost(plan.manifest, contentHash, plan.graph, policy, items);
  const registered = items.length
    ? await db.moduleArtifact.findMany({
        where: {
          trackId: track.id,
          OR: items.map(({ name, version }) => ({ name, version })),
        },
      })
    : [];
  const modules = items.map(({ publicKey, proof, ...spec }) => {
    const row = registered.find((row) => row.name === spec.name && row.version === spec.version);
    ensure(
      row && row.hash === spec.hash && row.proof === proof,
      'Unknown or replaced module ' + spec.name,
    );
    return { ...spec, team: policy.modules[spec.name].team, publisher: row.actor };
  });

  const old: Composition | null = JSON.parse(previous?.composition ?? 'null');
  const teams = new Set<string>(),
    changed = new Set<string>();
  if (!old || old.hostHash !== hostHash || old.policyRevision !== track.revision) {
    teams.add(policy.hostTeam);
    if (old) teams.add(old.hostTeam);
    changed.add('host');
  }
  for (const candidate of [...(old?.modules ?? []), ...modules]) {
    const before = old?.modules.find((item) => item.name === candidate.name);
    const after = modules.find((item) => item.name === candidate.name);
    if (
      before?.version === after?.version &&
      before?.hash === after?.hash &&
      before?.team === after?.team
    )
      continue;
    changed.add(candidate.name);
    teams.add(candidate.team);
  }
  // Identical content may need a renewed expiry or release key. Treat a
  // re-sign as a platform change and still require an independent final vote.
  if (!changed.size) teams.add(policy.hostTeam);
  return {
    mode: policy.mode,
    contract: policy.contract,
    policyRevision: track.revision,
    policyHash: scope.modulePolicyHash,
    base: track.head,
    hostHash,
    hostTeam: policy.hostTeam,
    modules,
    changed: [...changed],
    // Snapshot the earlier pins once, without embedding its review history.
    // Preview and approval must show the same diff even after a later rollout.
    previous:
      previous && old
        ? {
            label: previous.label,
            hostTeam: old.hostTeam,
            hostHash: old.hostHash,
            policyHash: old.policyHash,
            modules: old.modules
              .filter((item) => changed.has(item.name))
              .map(({ name, version, hash, team }) => ({ name, version, hash, team })),
          }
        : undefined,
    requiredTeams: [...teams].sort(),
    approvals: [],
  };
}

// Claim the slot in the same transaction as the release, even if two signers saw the same base.
export async function reserve(
  db: DB,
  deploymentId: string,
  runtime: string | undefined,
  label: string,
  composition: Composition | null,
) {
  if (!runtime) return;
  if (!composition) {
    conflict(
      !(await db.moduleTrack.findUnique({ where: trackWhere(deploymentId, runtime) })),
      'A module policy was enabled while building',
    );
    return;
  }
  const lock = await db.moduleTrack.updateMany({
    where: {
      deploymentId,
      runtime,
      pending: null,
      revision: composition.policyRevision,
      head: composition.base,
    },
    data: { pending: label },
  });
  conflict(lock.count === 1, 'The composition changed or another review is pending');
}

export async function reviseComposition(
  db: DB,
  r: Release,
  needsReview: boolean,
  data: Prisma.ReleaseUpdateManyMutationInput,
) {
  if (!r.runtime) return;
  const track = await db.moduleTrack.findUnique({ where: trackWhere(r.deploymentId, r.runtime) });
  if (!track) return;
  if (!needsReview && r.approval !== 'pending') return;
  conflict(
    r.composition && (r.sequence === track.head || track.pending === r.label),
    'Recompose the current head to change rollout',
  );
  const c: Composition = JSON.parse(r.composition);
  conflict(c.policyRevision === track.revision, 'Recompose under the current policy');
  if (track.pending !== r.label)
    await reserve(db, r.deploymentId, r.runtime, r.label, { ...c, base: track.head });
  data.approval = 'pending';
  data.composition = JSON.stringify({ ...c, approvals: [], rejectedTeam: undefined });
}

export async function finishReview(
  db: DB,
  r: Release,
  actor: string,
  approve: boolean,
  rejectedTeam?: string,
) {
  if (!r.runtime) return;
  const track = await db.moduleTrack.findUnique({ where: trackWhere(r.deploymentId, r.runtime) });
  if (!track) return;
  conflict(r.composition && track.pending === r.label, 'Review the current module candidate');
  const c: Composition = JSON.parse(r.composition);
  if (approve) {
    if (
      c.approvals.some((item) => item.actor === actor) ||
      c.modules.some((item) => item.publisher === actor && c.changed.includes(item.name))
    )
      throw new ForbiddenException('Final approval requires another reviewer');
    conflict(
      c.requiredTeams.every((team) => c.approvals.some((item) => item.team === team)),
      'Missing code owner approval',
    );
  }
  const changed = await db.moduleTrack.updateMany({
    where: { id: track.id, pending: r.label, revision: c.policyRevision },
    data: { pending: null, ...(approve ? { head: r.sequence! } : {}) },
  });
  conflict(changed.count, 'Module review changed');
  if (rejectedTeam) c.rejectedTeam = rejectedTeam;
  if (approve && !c.firstApprovedAt) c.firstApprovedAt = new Date().toISOString();
  // Rejecting an edit must never reactivate prior settings. Keep the approved
  // bytes as the base, explicitly paused, and allow a fresh composition.
  return {
    composition: JSON.stringify(c),
    ...(!approve && c.firstApprovedAt ? { isDisabled: true } : {}),
  };
}
