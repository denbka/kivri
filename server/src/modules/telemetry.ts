import { PrismaService } from '../prisma/prisma.service';
import { ensure } from '../device/rules';
import { Composition } from './composition';

export const moduleEvents = ['moduleLoaded', 'moduleError'];

// An installation may keep running a paused release. Accept only the names
// and versions from its approved composition. No stack, payload or URL is stored.
export async function recordModule(
  db: PrismaService,
  deploymentId: string,
  device: string,
  input: Record<string, unknown>,
) {
  const { type, subject, label, version } = input;
  ensure(
    typeof label === 'string' &&
      /^v[1-9]\d{0,12}$/.test(label) &&
      typeof type === 'string' &&
      moduleEvents.includes(type) &&
      typeof subject === 'string' &&
      typeof version === 'string',
    'Invalid module event',
  );
  const release = await db.release.findUnique({
    where: { deploymentId_label: { deploymentId, label } },
    select: {
      runtime: true,
      approval: true,
      composition: true,
      moduleContract: true,
      proof: true,
    },
  });
  ensure(
    release?.composition &&
      release.moduleContract &&
      release.runtime === input.runtime &&
      release.proof,
    'Invalid module release',
  );
  const scope = JSON.parse(
    Buffer.from(release.proof.split('.')[1], 'base64url').toString('utf8'),
  ).ota;
  const graph: Composition = JSON.parse(release.composition);
  ensure(graph.firstApprovedAt || release.approval === 'approved', 'Unapproved module release');
  ensure(
    scope.platform === input.platform &&
      graph.modules.some((item) => item.name === subject && item.version === version),
    'Unknown module version',
  );
  await db.event.create({ data: { deploymentId, device, type, subject, variant: label } });
}

type Counter = {
  type: string;
  subject: string;
  variant: string | null;
  devices: number;
  count: number;
};
export async function moduleMetrics(db: PrismaService, deploymentId: string, events: Counter[]) {
  const signals = events.filter((e) => moduleEvents.includes(e.type) && e.variant);
  if (!signals.length) return [];
  const labels = [...new Set(signals.map((e) => e.variant!))];
  const rows = await db.release.findMany({
    where: { deploymentId, label: { in: labels } },
    select: { runtime: true, label: true, composition: true },
  });
  const counters = new Map(signals.map((e) => [e.variant + '/' + e.subject + '/' + e.type, e]));
  return rows.flatMap((row) => {
    if (!row.composition) return [];
    const graph: Composition = JSON.parse(row.composition);
    return graph.modules.flatMap(({ name, team, version }) => {
      const key = row.label + '/' + name + '/';
      const loaded = counters.get(key + 'moduleLoaded');
      const failed = counters.get(key + 'moduleError');
      if (!loaded && !failed) return [];
      return [
        {
          runtime: row.runtime,
          label: row.label,
          name,
          version,
          team,
          loads: loaded?.count ?? 0,
          errors: failed?.count ?? 0,
          loadedDevices: loaded?.devices ?? 0,
          affectedDevices: failed?.devices ?? 0,
        },
      ];
    });
  });
}
