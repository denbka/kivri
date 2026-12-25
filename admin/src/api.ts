// Thin client for the server's /management API.
// Bearer tokens stay in memory. Only the cookie-auth marker survives a reload.

import { ApiError } from './ApiError';
import type {
  ModulePolicy,
  Track,
  Inventory,
  ModuleLock,
  ModuleMetric,
  Artifact,
  Composition,
  Change,
  ReviewPolicy,
  Decision,
} from './delivery';
export type Role = 'admin' | 'operator' | 'approver' | 'viewer';
type Channel = {
  name: string;
  type: string;
  enabled: boolean;
  available: boolean;
  events: string[];
  choices: string[];
};
export type Integrations = {
  webhook: boolean;
  sentry: boolean;
  routes?: Channel[];
  filters?: Record<string, string[]>;
};

export type Scope = { app: string; deployments: string[]; teams?: string[] };
export interface Identity {
  scope?: Scope;
  binding?: string;
  id: string;
  name: string;
  role: Role;
  configKeyId: string | null;
  managementServer?: string;
  deviceServer?: string | null;
  configPublicKey: string | null;
  integrations: Integrations;
}

export type KeyRole = Role | 'ci';
export interface AccessKey {
  scope?: Scope;
  id: string;
  name: string;
  role: KeyRole;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
}

export interface AuditEntry {
  id: string;
  createdAt: string;
  actor: string;
  role: string;
  method: string;
  path: string;
  status: number;
  detail?: string | null;
}

export interface Delivery {
  id: string;
  type: string;
  channel: string;
  status: string;
  attempts: number;
  createdAt: string;
  lastError: string | null;
}

export interface Automation {
  autoLimit?: number;
  steps: number[];
  intervalMinutes: number;
  minDevices: number;
  failurePercent: number;
  enabled: boolean;
  regression?: { maxFailurePp: number; sustainMinutes: number; windowHours: number };
}

export interface GuardState {
  status: 'healthy' | 'no_baseline' | 'low_sample' | 'watching' | 'stopped';
  baseline: string | null;
  devices: number;
  baselineDevices: number;
  failurePp: number | null;
  since: string;
}

export type Project = { id: string; name: string; revision: number };
export type Platform = 'ios' | 'android';
export type LinkInput =
  { platform: Platform; name: string } | { platform: Platform; appId: string };
export type ReportBucket = {
  bucket: string;
  installs: number;
  downloads: number;
  failures: number;
};
export type DeploymentStats = {
  protected?: boolean;
  series?: ReportBucket[];
  hasReleases?: boolean;
  firstReleaseAt?: string | null;
  recoveryStatus?: { label: string; affected: number; recovered: number };
  rolloutStatus?: {
    label: string;
    state: 'stopped' | 'paused' | 'automatic' | 'incident';
    rollout: number;
    runtimeFailures?: number;
  };
  pendingSettings?: number;
  pendingReleases?: { label: string; revision: number }[];
  name: string;
  devices: number;
  installs: number;
  failures: number;
  downloads: number;
  stops: number;
  active: {
    label: string;
    runtime: string | null;
    rollout: number;
    manualRevision?: number;
    targeted?: boolean;
  }[];
  pending: number;
  stopped: boolean;
  held: boolean;
};
export type ProjectApp = {
  signingEnabled?: boolean;
  id: string;
  name: string;
  platform: Platform | null;
  projectId: string | null;
  bytes: number;
  deployments: DeploymentStats[];
};
export interface CoverageRow {
  app: string;
  platform: Platform;
  deployment: string;
  runtime: string;
  appVersion: string;
  contract: string | null;
  release: { label: string; revision: number; packageHash: string; rollout: number } | null;
  state: 'missing' | 'pending' | 'paused' | 'stopped' | 'rejected' | 'candidate' | 'inactive';
  observed: number | null;
  confirmed: number | null;
  unconfirmed: number | null;
}
export interface Coverage {
  project: string;
  projectId: string;
  days: number;
  asOf: string;
  enabled: boolean;
  rows: CoverageRow[];
}

export type Dashboard = {
  projects: Project[];
  apps: ProjectApp[];
  days: number;
  asOf: string;
  capacity: { totalBytes: number; freeBytes: number } | null;
};

export interface AppSummary {
  membership?: { projectId: string; platform: Platform; project: { name: string } } | null;
  id: string;
  name: string;
  createdAt: string;
  signingEnabled: boolean;
  deployments: { name: string; key: string }[];
}

export interface Deployment {
  protected: boolean;
  id: string;
  name: string;
  key: string;
  createdAt: string;
}

export type Audience = Record<string, (string | number | boolean)[]> | null;

export interface SettingInput {
  key: string;
  kind: 'flag' | 'config';
  enabled: boolean;
  value: unknown;
  fallback: unknown;
  rollout: number;
  description: string;
  appVersion: string;
  audience: Audience;
  owner: string | null;
  expiresAt: string | null;
  archived: boolean;
  experiment: { goal: string; minDevices: number } | null;
  revision?: number;
}

export interface Setting extends SettingInput {
  revision: number;
  updatedAt: string;
  lifecycle: {
    status: 'archived' | 'expired' | 'disabled' | 'stale' | 'active';
    lastExposureAt: string | null;
    stale: boolean;
    dueSoon: boolean;
  };
}
type ExperimentSide = { devices: number; conversions: number | null; rate: number | null };

export interface Experiment {
  key: string;
  revision: number;
  experimentRevision: number;
  goal: string;
  minDevices: number;
  days: number;
  status: 'collecting' | 'ready';
  value: ExperimentSide;
  fallback: ExperimentSide;
  deltaPp: number | null;
}

export interface Policy {
  enabled: boolean;
  minDevices: number;
  failurePercent: number;
  windowHours: number;
}

export interface Analytics {
  health?: { label: string; devices: number; failed: number }[];
  modules?: ModuleMetric[];
  days: number;
  active: { subject: string; devices: number }[];
  reports: { label: string; status: string; count: number }[];
  events: {
    type: string;
    subject: string;
    variant: string;
    devices: number;
    count: number;
    bytes: number;
    saved: number;
  }[];
  daily: { day: string; downloads: number; installs: number; failures: number }[];
  activity: {
    id: string;
    changeId?: string | null;
    type: string;
    subject: string;
    variant: string;
    createdAt: string;
  }[];
}

export interface PreviewMetadata {
  modulePlan?: { graph: string; manifest: string[] };
  appVersion: string;
  runtime?: string;
  platform?: string;
  rollout?: number | null;
  isDisabled?: boolean;
  audience?: Audience;
  sequence?: number;
  proof?: string;
  packageHash?: string;
}

export interface Preview {
  composition?: Composition;
  ok: boolean;
  nextLabel: string;
  requiresApproval: boolean;
  signingKeyId: string | null;
  signature: 'verified' | 'unchecked' | 'invalid';
  errors: string[];
  warnings: string[];
  reach: {
    days: number;
    observed: number;
    compatible: number;
    estimated: number | null;
    targeted: boolean;
  };
  rollout: number;
}

export interface ReleaseSample {
  label: string;
  appVersion: string;
  runtime: string | null;
  releasedAt: string;
  devices: number;
  succeeded: number;
  failed: number;
  downloads: number;
  bytes: number;
  saved: number;
  successPercent: number | null;
  failurePercent: number | null;
  reusePercent: number | null;
}

export type RecoveryGroup = 'affected' | 'waiting' | 'staged' | 'unknown';
export type RecoveryReason =
  | 'network'
  | 'timeout'
  | 'storage'
  | 'preparation'
  | 'expired'
  | 'verification'
  | 'launch'
  | 'runtime';
export interface RecoveryRow {
  installation: string;
  reason: RecoveryReason | null;
  version: string | null;
  status: 'waiting' | 'staged' | 'unknown' | 'same' | 'newer' | 'previous';
  timeline: {
    type:
      | 'offered'
      | 'waiting'
      | 'deliveryFailed'
      | 'staged'
      | 'ready'
      | 'launchFailed'
      | 'runtimeFailure'
      | 'running'
      | 'rejected';
    label: string;
    at: string;
    reason?: RecoveryReason;
  }[];
}
export interface Recovery {
  label: string;
  days: number;
  since: string;
  until: string;
  total: number;
  affected: number;
  delivery: number;
  launch: number;
  runtime: number;
  runtimeRecovered: number;
  recovered: number;
  same: number;
  newer: number;
  previous: number;
  confirmed: number;
  waiting: number;
  staged: number;
  unknown: number;
  group: RecoveryGroup;
  page: number;
  pageSize: number;
  rows: RecoveryRow[];
  changes?: { createdAt: string; type: string; subject: string; changeId?: string | null }[];
}

export interface Comparison {
  since: string;
  until: string;
  days: number;
  candidate: ReleaseSample | null;
  baseline: ReleaseSample | null;
  delta: { successPp: number | null; failurePp: number | null; reusePp: number | null };
  status: 'insufficient' | 'regression' | 'improved' | 'stable' | 'threshold';
  reason: 'no_release' | 'no_baseline' | 'low_sample' | null;
  guard: Omit<Policy, 'windowHours'>;
}

export interface Release {
  composition?: Composition | null;
  proof: string | null;
  approval: 'pending' | 'approved' | 'rejected' | 'none';
  submittedBy: string | null;
  requestedBy: string | null;
  reviewedBy: string | null;
  revision: number;
  automation: Automation | null;
  guardState: GuardState | null;
  stageStartedAt: string | null;
  runtimeFailures?: number;
  stageReport?: {
    until: string;
    observed?: number;
    devices: number;
    failed: number;
    downloads: number;
  };
  runtime: string | null;
  scope: {
    platform: string;
    sequence: number;
    expires: number;
    deployments: string[];
    data?: { write: number; min: number; max: number };
    sourceMapHash?: string;
    review?: string;
  } | null;
  rollbackData?: { state: 'compatible' | 'incompatible' | 'manual'; low?: number; high?: number };
  audience: Audience;
  stoppedAt: string | null;
  label: string;
  appVersion: string;
  packageHash: string;
  blobId: string;
  blobSha256: string | null;
  size: number;
  signed: boolean;
  signingKeyId: string | null;
  description: string | null;
  isMandatory: boolean;
  isDisabled: boolean;
  rollout: number | null;
  releaseMethod: 'Upload' | 'Promote' | 'Rollback';
  originalLabel: string | null;
  originalDeployment: string | null;
  releasedAt: string;
  deployment: string;
}

export interface Metrics {
  downloaded: number;
  installed: number;
  failed: number;
}

export interface Signing {
  previousKeyId: string | null;
  app: string;
  enabled: boolean;
  keyId: string | null;
  publicKey: string | null;
}

export interface ReleasePatch {
  revision?: number;
  automation?: Automation | null;
  expectedLabel?: string;
  expectedHash?: string;
  audience?: Audience;
  appVersion?: string;
  description?: string;
  isMandatory?: boolean;
  isDisabled?: boolean;
  rollout?: number | null;
}

const STORE = 'kivri.session';

interface Session {
  server: string;
  key: string;
  sso?: true;
}

const oidcSession: Session = { server: '/api', key: '', sso: true };

function loadSession(): Session | null {
  if (window.location.hash === '#sso') {
    // A redirect marker only selects cookie auth. /management/me checks the session.
    window.history.replaceState(null, '', window.location.pathname + '#/');
    saveSession(oidcSession);
    return oidcSession;
  }
  try {
    const raw = sessionStorage.getItem(STORE);
    const value = raw ? (JSON.parse(raw) as Session) : null;
    if (value?.sso === true) {
      saveSession(oidcSession);
      return oidcSession;
    }
  } catch {
    // Drop corrupt data along with credentials left by older versions.
  }
  saveSession(null);
  return null;
}

export function saveSession(s: Session | null) {
  try {
    if (s?.sso) sessionStorage.setItem(STORE, JSON.stringify(oidcSession));
    else sessionStorage.removeItem(STORE);
  } catch {
    /* private mode: session just won't survive a reload */
  }
}

export { ApiError };

let session = loadSession();
// Cookies are shared across tabs. Bind this document to the identity that opened it.
let tabActor: string | undefined;
let initialIdentity: Promise<Identity> | undefined;
export const hasSession = () => session !== null;
let onUnauthorized: () => void = () => {};

export function setSession(s: Session | null) {
  session = s;
  tabActor = undefined;
  initialIdentity = undefined;
  saveSession(s);
}

window.addEventListener('pageshow', (event) => {
  if (event.persisted && session && !session.sso) {
    setSession(null);
    onUnauthorized();
  }
});

export function handleUnauthorized(fn: () => void) {
  onUnauthorized = fn;
}

async function request<T>(
  path: string,
  init: { method?: string; json?: unknown; form?: FormData; auth?: Session } = {},
): Promise<T> {
  const auth = init.auth ?? session;
  if (!auth) throw new ApiError('not signed in', 401);

  const headers: Record<string, string> = auth.sso
    ? { 'X-Now-Session': '1' }
    : { authorization: `Bearer ${auth.key}` };
  if (auth.sso) {
    if (tabActor) headers['X-Now-Actor'] = tabActor;
    else if (path !== 'management/me') throw new ApiError('Verify the SSO session first.', 401);
  }
  let body: string | FormData | undefined = init.form;
  if (init.json !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(init.json);
  }

  const invalidUrl = 'Enter an API base URL without credentials, query or fragment.';
  let url: URL;
  try {
    url = new URL(auth.sso ? '/api' : auth.server, window.location.origin);
  } catch {
    throw new ApiError(invalidUrl, 400);
  }
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new ApiError(invalidUrl, 400);
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    throw new ApiError('Use HTTPS for the management API outside localhost.', 400);
  if (url.origin !== window.location.origin)
    throw new ApiError('Use the API on the same origin as Console.', 400);
  const res = await fetch(`${url.href.replace(/\/+$/, '')}/${path}`, {
    method: init.method ?? 'GET',
    headers,
    cache: 'no-store',
    redirect: 'error',
    credentials: auth.sso ? 'same-origin' : 'omit',
    mode: 'same-origin',
    body,
  });
  const text = await res.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    if (res.ok) throw new ApiError('Unexpected response. Check the API base URL.', res.status);
    data = { message: res.statusText || 'Management API unavailable' };
  }
  if (!res.ok) {
    if (res.status === 401 && !init.auth && auth === session) onUnauthorized();
    const m = data?.message ?? res.statusText;
    throw new ApiError(Array.isArray(m) ? m.join(', ') : String(m), res.status);
  }
  return data as T;
}

const e = encodeURIComponent;
const dep = (app: string, d: string) => `management/apps/${e(app)}/deployments/${e(d)}`;

const modules = (app: string, d: string, r: string) => dep(app, d) + '/modules/' + e(r);

async function readIdentity(auth?: Session) {
  const active = auth ?? session;
  const me = await request<Identity>('management/me', { auth });
  if (!['admin', 'operator', 'viewer', 'approver'].includes(me.role))
    throw new ApiError(
      'Use a personal access key to sign in. CI keys are scoped to the CLI and API.',
      403,
    );
  if (active?.sso && active === session) {
    const actor = me.binding ?? `${me.id}.${me.role}`;
    if (!me.id || (tabActor && tabActor !== actor)) {
      onUnauthorized();
      throw new ApiError('SSO identity changed. Sign in again.', 401);
    }
    tabActor = actor;
  }
  // Only surface the validated API base to the setup guide. Session credentials stay private.
  const base = active?.sso ? '/api' : active?.server;
  return {
    ...me,
    managementServer: base
      ? new URL(base, window.location.origin).href.replace(/\/+$/, '')
      : undefined,
  };
}

export const api = {
  oidc: async () => {
    const r = await fetch('/api/auth/oidc', {
      cache: 'no-store',
      mode: 'same-origin',
      credentials: 'omit',
      redirect: 'error',
    });
    if (!r.ok) throw new ApiError('Single sign-on discovery failed.', r.status);
    return (await r.json()).enabled === true;
  },
  logout: async () => {
    if (session?.sso) await request('auth/oidc/logout', { method: 'POST', auth: session });
  },
  me: (auth?: Session) => {
    if (auth || !session?.sso || tabActor) return readIdentity(auth);
    // Concurrent mounts share just the first unbound /me request.
    return (initialIdentity ??= readIdentity().finally(() => {
      initialIdentity = undefined;
    }));
  },
  keys: () => request<AccessKey[]>('management/keys'),
  createKey: (name: string, role: KeyRole, expiresAt?: string, scope?: Scope) =>
    request<AccessKey & { token: string }>('management/keys', {
      method: 'POST',
      json: { name, role, expiresAt, scope },
    }),
  rotateAccessKey: (id: string) =>
    request<AccessKey & { token: string }>(`management/keys/${e(id)}/rotate`, { method: 'POST' }),
  revokeKey: (id: string) => request(`management/keys/${e(id)}`, { method: 'DELETE' }),
  audit: (before?: string, limit = 100) =>
    request<AuditEntry[]>(
      'management/audit?limit=' + limit + (before ? '&before=' + e(before) : ''),
    ),
  protection: (a: string, d: string, enabled: boolean) =>
    request<{ protected: boolean }>(dep(a, d) + '/protection', {
      method: 'PUT',
      json: { protected: enabled },
    }),
  integrations: (a: string, d: string) => request<Integrations>(dep(a, d) + '/integrations'),
  saveIntegrations: (a: string, d: string, json: Integrations) =>
    request<Integrations>(dep(a, d) + '/integrations', { method: 'PUT', json }),
  testNotification: (a: string, d: string, channel: string) =>
    request(dep(a, d) + '/integrations/test', { method: 'POST', json: { channel } }),
  retryDelivery: (a: string, d: string, id: string) =>
    request(dep(a, d) + '/deliveries/' + e(id) + '/retry', { method: 'POST', json: {} }),
  confirmStage: (a: string, d: string, r: Release) =>
    request(dep(a, d) + '/release/' + e(r.label) + '/confirm', {
      method: 'POST',
      json: { revision: r.revision },
    }),
  deliveries: (a: string, d: string) => request<Delivery[]>(dep(a, d) + '/deliveries'),
  review: (
    app: string,
    d: string,
    label: string,
    revision: number,
    decision: 'approve' | 'reject',
  ) =>
    request<Release>(`${dep(app, d)}/release/${e(label)}/review`, {
      method: 'POST',
      json: { decision, revision },
    }),

  coverage: (name: string) => request<Coverage>('management/projects/coverage?name=' + e(name)),
  projects: (days: number) => request<Dashboard>('management/projects?days=' + days),
  createProject: (name: string, platforms: LinkInput[]) =>
    request<Project>('management/projects', { method: 'POST', json: { name, platforms } }),
  renameProject: (p: Project, name: string) =>
    request<Project>('management/projects/' + e(p.id), {
      method: 'PATCH',
      json: { name, revision: p.revision },
    }),
  addPlatform: (p: Project, item: LinkInput) =>
    request<Project>('management/projects/' + e(p.id) + '/platforms', {
      method: 'POST',
      json: { ...item, revision: p.revision },
    }),
  detachPlatform: (p: Project, appId: string) =>
    request<Project>(
      'management/projects/' + e(p.id) + '/platforms/' + e(appId) + '?revision=' + p.revision,
      { method: 'DELETE' },
    ),
  removeProject: (p: Project) =>
    request('management/projects/' + e(p.id) + '?revision=' + p.revision, { method: 'DELETE' }),
  apps: () => request<AppSummary[]>('management/apps'),
  createApp: (name: string) =>
    request<AppSummary>('management/apps', { method: 'POST', json: { name } }),
  deleteApp: (app: string) => request(`management/apps/${e(app)}`, { method: 'DELETE' }),

  signing: (app: string) => request<Signing>(`management/apps/${e(app)}/signing`),
  setSigningKey: (app: string, publicKey: string, keepPrevious = false) =>
    request<Signing>(`management/apps/${e(app)}/signing`, {
      method: 'PUT',
      json: { publicKey, keepPrevious },
    }),
  retireKey: (app: string) =>
    request<Signing>(`management/apps/${e(app)}/signing/previous`, { method: 'DELETE' }),
  removeSigningKey: (app: string) =>
    request<Signing>(`management/apps/${e(app)}/signing`, { method: 'DELETE' }),

  deployments: (app: string) => request<Deployment[]>(`management/apps/${e(app)}/deployments`),
  createDeployment: (app: string, name: string) =>
    request<Deployment>(`management/apps/${e(app)}/deployments`, {
      method: 'POST',
      json: { name },
    }),
  deleteDeployment: (app: string, d: string) => request(dep(app, d), { method: 'DELETE' }),
  rotateKey: (app: string, d: string) =>
    request<Deployment>(`${dep(app, d)}/rotate-key`, { method: 'POST' }),

  history: (app: string, d: string, stage = false) =>
    request<Release[]>(`${dep(app, d)}/history${stage ? '?stage=1' : ''}`),
  metrics: (app: string, d: string) => request<Metrics>(`${dep(app, d)}/metrics`),
  patchRelease: (app: string, d: string, label: string, patch: ReleasePatch) =>
    request<Release>(`${dep(app, d)}/release/${e(label)}`, { method: 'PATCH', json: patch }),
  promote: (app: string, from: string, to: string, body: ReleasePatch = {}) =>
    request<Release>(`${dep(app, from)}/promote/${e(to)}`, { method: 'POST', json: body }),
  preview: (app: string, d: string, metadata: PreviewMetadata) => {
    // Only the metadata used to check eligibility belongs in the dry run.
    const {
      appVersion,
      runtime,
      platform,
      rollout,
      isDisabled,
      audience,
      sequence,
      proof,
      packageHash,
      modulePlan,
    } = metadata;
    return request<Preview>(dep(app, d) + '/preview', {
      method: 'POST',
      json: {
        appVersion,
        runtime,
        platform,
        rollout,
        isDisabled,
        audience,
        sequence,
        proof,
        packageHash,
        modulePlan,
      },
    });
  },
  recovery: (
    app: string,
    d: string,
    label: string,
    days: number,
    group: RecoveryGroup,
    page: number,
  ) => {
    const params = new URLSearchParams({
      label,
      days: String(days),
      group,
      page: String(page),
      changes: '1',
    });
    return request<Recovery>(dep(app, d) + '/recovery?' + params);
  },
  comparison: (app: string, d: string, days: number, label?: string, baseline?: string) => {
    const params = new URLSearchParams({ days: String(days) });
    if (label) params.set('label', label);
    if (baseline) params.set('baseline', baseline);
    return request<Comparison>(dep(app, d) + '/comparison?' + params);
  },
  upload: (app: string, d: string, form: FormData) =>
    request<Release>(dep(app, d) + '/release', { method: 'POST', form }),
  moduleTracks: (a: string, d: string) => request<Track[]>(dep(a, d) + '/modules'),
  inventory: (a: string, d: string, r: string, before?: string) =>
    request<Inventory>(modules(a, d, r) + (before ? '?before=' + e(before) : '')),
  modulePolicy: (a: string, d: string, r: string, config: ModulePolicy, revision: number) =>
    request<Inventory>(modules(a, d, r), { method: 'PUT', json: { config, revision } }),
  modulePlan: (a: string, d: string, track: Inventory, versions: Record<string, string>) =>
    request<ModuleLock>(modules(a, d, track.runtime) + '/plan', {
      method: 'POST',
      json: { base: track.head, policyRevision: track.revision, versions },
    }),
  publishModule: (a: string, d: string, r: string, name: string, form: FormData) =>
    request<Artifact>(modules(a, d, r) + '/artifacts/' + e(name), { method: 'POST', form }),
  moduleFile: (a: string, d: string, r: string, item: Artifact) =>
    request<Artifact>(modules(a, d, r) + '/artifacts/' + e(item.name) + '/' + e(item.version)),
  ownerReview: (
    a: string,
    d: string,
    r: string,
    item: Release,
    team: string,
    decision: Decision,
  ) =>
    request<{ revision: number }>(modules(a, d, r) + '/review/' + e(item.label), {
      method: 'POST',
      json: { team, revision: item.revision, decision },
    }),
  settingReview: (a: string, d: string) => request<ReviewPolicy>(dep(a, d) + '/setting-review'),
  setSettingReview: (a: string, d: string, enabled: boolean) =>
    request<ReviewPolicy>(dep(a, d) + '/setting-review', { method: 'PUT', json: { enabled } }),
  settingChange: (a: string, d: string, id: string) =>
    request<Change>(dep(a, d) + '/setting-changes/' + e(id)),
  settingChanges: (a: string, d: string, status: string, key: string, before?: string) => {
    const query = new URLSearchParams();
    if (status) query.set('status', status);
    if (key) query.set('key', key);
    if (before) query.set('before', before);
    return request<{ items: Change[]; next: string | null }>(
      dep(a, d) + '/setting-changes?' + query,
    );
  },
  reviewSetting: (a: string, d: string, item: Change, decision: Decision) =>
    request<Change>(dep(a, d) + '/setting-changes/' + e(item.id) + '/review', {
      method: 'POST',
      json: { decision, revision: item.revision },
    }),
  restoreSetting: (
    a: string,
    d: string,
    item: Change,
    side: 'before' | 'after',
    revision: number,
    review: boolean,
  ) =>
    request<Setting | Change>(
      dep(a, d) +
        '/settings/' +
        e(item.key) +
        '/restore/' +
        e(item.id) +
        (review ? '?requireReview=true' : ''),
      { method: 'POST', json: { side, revision } },
    ),
  disableSetting: (a: string, d: string, item: Setting) =>
    request<Setting>(dep(a, d) + '/settings/' + e(item.key) + '/disable', {
      method: 'POST',
      json: { revision: item.revision },
    }),
  settings: (a: string, d: string) => request<Setting[]>(dep(a, d) + '/settings'),
  save: (a: string, d: string, s: SettingInput, review = false) => {
    const {
      key,
      kind,
      value,
      fallback,
      enabled,
      rollout,
      description,
      appVersion,
      audience,
      owner,
      expiresAt,
      archived,
      experiment,
      revision = 0,
    } = s;
    return request<Setting | Change>(
      dep(a, d) + '/settings/' + e(key) + (review ? '?requireReview=true' : ''),
      {
        method: 'PUT',
        json: {
          kind,
          value,
          fallback,
          enabled,
          rollout,
          description,
          appVersion,
          audience,
          owner,
          expiresAt,
          archived,
          experiment,
          revision,
        },
      },
    );
  },
  remove: (a: string, d: string, key: string, revision: number, review = false) =>
    request<Setting | Change>(
      dep(a, d) +
        '/settings/' +
        e(key) +
        '?revision=' +
        revision +
        (review ? '&requireReview=true' : ''),
      { method: 'DELETE' },
    ),
  experiment: (a: string, d: string, key: string) =>
    request<Experiment>(dep(a, d) + '/settings/' + e(key) + '/experiment'),
  analytics: (a: string, d: string, days: number, health = false) =>
    request<Analytics>(dep(a, d) + '/analytics?days=' + days + (health ? '&health=1' : '')),
  policy: (a: string, d: string) => request<Policy>(dep(a, d) + '/policy'),
  savePolicy: (a: string, d: string, json: Policy) =>
    request<Policy>(dep(a, d) + '/policy', { method: 'PUT', json }),
  rollback: (
    app: string,
    d: string,
    targetLabel?: string,
    proof?: string,
    expectedLabel?: string,
  ) =>
    request<Release>(`${dep(app, d)}/rollback`, {
      method: 'POST',
      json: { targetLabel, proof, expectedLabel },
    }),
};
