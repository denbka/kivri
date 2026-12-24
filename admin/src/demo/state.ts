import type {
  api,
  AccessKey,
  Analytics,
  AppSummary,
  AuditEntry,
  Delivery,
  Deployment,
  Identity,
  Integrations,
  Platform,
  Policy,
  Project,
  Release,
  Setting,
  Signing,
} from '../api';
import type { Change, Inventory, ReviewPolicy } from '../delivery';
import { ApiError } from '../ApiError';

export type Client = Omit<typeof api, 'oidc' | 'logout' | 'me'>;
export type Environment = {
  app: string;
  dep: Deployment;
  devices: number;
  // In the recovery exercise a single installation reports each launch explicitly.
  launches?: { label: string; ready: string; failure?: string }[];
  history: Release[];
  activity: Analytics['activity'];
  policy: Policy;
  review: ReviewPolicy;
  settings: Setting[];
  changes: Change[];
  tracks: Inventory[];
  plan?: { runtime: string; versions: Record<string, string> };
  integrations: Integrations;
  deliveries: Delivery[];
};
export type Application = Omit<AppSummary, 'deployments' | 'signingEnabled'> & {
  signing: Signing;
  environments: Environment[];
};

export const copy = structuredClone;
export const date = (minutesAgo = 0) => new Date(Date.now() - minutesAgo * 60000).toISOString();
let serial = 0;
export const id = () => 'demo-' + ++serial;
export const publicKey = '-----BEGIN PUBLIC KEY-----\nDEMO ONLY\n-----END PUBLIC KEY-----';
export const projects: Project[] = [];
export const apps: Application[] = [];
export const keys: AccessKey[] = [];
export const audit: AuditEntry[] = [];

export function identity(name: string, team?: string): Identity {
  return {
    id: team ? 'owner-' + team : name,
    name,
    role: name === 'Alex' ? 'admin' : 'approver',
    scope: team ? { app: '', deployments: [], teams: [team] } : undefined,
    configKeyId: 'demo-config',
    configPublicKey: publicKey,
    integrations: { webhook: true, sentry: true },
  };
}
export let actor = identity('Alex');
export function actAs(who: Identity) {
  actor = who;
}

export function requireItem<T>(item: T | undefined): T {
  if (!item) throw new ApiError('Not Found', 404);
  return item;
}

export function check(ok: unknown, message = 'Bad Request'): asserts ok {
  if (!ok) throw new ApiError(message, 409);
}

export const app = (name: string) => requireItem(apps.find((a) => a.name === name));
export const env = (name: string, dep: string) =>
  requireItem(app(name).environments.find((e) => e.dep.name === dep));
export const release = (e: Environment, label: string) =>
  requireItem(e.history.find((r) => r.label === label));
export const track = (e: Environment, runtime: string) =>
  requireItem(e.tracks.find((t) => t.runtime === runtime));
export const approved = (r: Release) => r.approval === 'none' || r.approval === 'approved';
export const live = (r: Release) => approved(r) && !r.isDisabled && !r.stoppedAt;

export function log(path: string, method = 'POST', detail?: string) {
  audit.unshift({
    id: id(),
    createdAt: date(),
    actor: actor.id,
    role: actor.role,
    method,
    path: '/management/' + path,
    status: 200,
    detail,
  });
}

export function notification(type: string, channel: string, failed = false): Delivery {
  return {
    id: id(),
    type,
    channel,
    createdAt: date(),
    status: failed ? 'failed' : 'sent',
    attempts: 1,
    lastError: failed ? 'HTTP 503' : null,
  };
}

export function record(
  e: Environment,
  type: string,
  subject: string,
  variant = '',
  changeId?: string,
) {
  e.activity.unshift({ id: id(), type, subject, variant, createdAt: date(), changeId });
  log(
    'apps/' + e.app + '/deployments/' + e.dep.name,
    type === 'settingSaved' ? 'PUT' : 'POST',
    type + ' · ' + subject,
  );
  for (const route of e.integrations.routes ?? []) {
    if (route.enabled && route.events.includes(type))
      e.deliveries.unshift(notification(type, route.name));
  }
}

export function addEnvironment(a: Application, name: string) {
  check(
    !a.environments.some((e) => e.dep.name === name),
    `deployment "${name}" already exists for app "${a.name}"`,
  );
  const dep: Deployment = {
    id: id(),
    name,
    key: id(),
    createdAt: date(),
    protected: !/^(stage|staging)$/i.test(name.trim()),
  };
  const choices = [
    'Upload',
    'Promote',
    'Rollback',
    'approved',
    'autoStop',
    'stageAdvanced',
    'settingSaved',
    'settingDisabled',
  ];
  a.environments.push({
    app: a.name,
    dep,
    devices: 0,
    history: [],
    activity: [],
    settings: [],
    changes: [],
    tracks: [],
    deliveries: [],
    policy: { enabled: false, minDevices: 50, failurePercent: 2, windowHours: 24 },
    review: { enabled: false, locked: false },
    integrations: {
      webhook: true,
      sentry: true,
      routes: [
        {
          name: 'webhook',
          type: 'webhook',
          enabled: true,
          available: true,
          events: choices,
          choices: [...choices, 'crash', 'rejected', 'runtimeFailure', 'deliveryFailed'],
        },
        {
          name: 'sentry',
          type: 'sentry',
          enabled: true,
          available: true,
          events: ['autoStop', 'crash', 'rejected'],
          choices: ['autoStop', 'crash', 'rejected', 'runtimeFailure', 'deliveryFailed'],
        },
      ],
    },
  });
  return dep;
}

export function addApp(name: string, project?: Project, platform?: Platform) {
  check(!apps.some((a) => a.name === name), `app "${name}" already exists`);
  const a: Application = {
    id: id(),
    name,
    createdAt: date(42000),
    membership: project && platform ? { projectId: project.id, platform, project } : null,
    signing: { app: name, enabled: false, keyId: null, publicKey: null, previousKeyId: null },
    environments: [],
  };
  apps.push(a);
  for (const d of ['Production', 'Staging']) addEnvironment(a, d);
  return a;
}
