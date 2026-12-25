const app = '/management/apps/{app}';
const dep = app + '/deployments/{deployment}';
const modulePath = dep + '/modules/{runtime}';
const modulePolicy = {
  mode: 'split',
  platform: 'ios',
  contract: '1.0.0',
  hostTeam: 'platform',
  modules: { training: { team: 'practice', publicKey: 'TEAM_PUBLIC_PEM' } },
};
const identity = {
  deploymentKey: 'YOUR_DEPLOYMENT_KEY',
  clientUniqueId: 'installation-42',
  appVersion: '1.0.0',
  platform: 'ios',
  runtime: 'ios-42',
};
const plan = {
  steps: [1, 5, 25, 50, 100],
  enabled: true,
  intervalMinutes: 30,
  minDevices: 50,
  failurePercent: 8,
  regression: { maxFailurePp: 2, sustainMinutes: 15, windowHours: 24 },
};
const integration = { webhook: true, sentry: false };
const assignment = {
  ...identity,
  subject: 'newHome',
  revision: 1,
  variant: 'value',
  goal: 'finish',
  attributes: { tier: 'pro' },
};
const events = {
  ready: { ...identity, type: 'ready', subject: 'v1' },
  runtimeFailure: { ...identity, type: 'runtimeFailure', subject: 'v2', once: true },
  crash: { ...identity, type: 'crash', subject: 'v2', fallbackLabel: 'v1', once: true },
  waiting: {
    ...identity,
    type: 'rejected',
    subject: 'v1',
    delivery: 'waiting',
    reason: 'network',
    once: true,
  },
  exhausted: {
    ...identity,
    type: 'rejected',
    subject: 'v1',
    delivery: 'exhausted',
    reason: 'timeout',
    once: true,
  },
  moduleLoaded: {
    ...identity,
    type: 'moduleLoaded',
    label: 'v1',
    subject: 'training',
    version: '1.0.0',
  },
  moduleError: {
    ...identity,
    type: 'moduleError',
    label: 'v1',
    subject: 'training',
    version: '1.0.0',
  },
  exposure: { ...assignment, type: 'exposure' },
  conversion: { ...assignment, type: 'conversion' },
};
const operations = [
  [
    'POST',
    '/device/resolve',
    'Resolve flags and updates',
    {
      ...identity,
      settingsOnly: false,
      attributes: { tier: 'pro' },
      nonce: 'GENERATE_FRESH_NONCE',
    },
  ],
  ['POST', '/device/events', 'Report launch or experiment event', events.ready],
  ['GET', '/device/chunks/{hash}', 'Fetch a block or Hermes patch by hash'],
  ['GET', '/auth/oidc', 'Check enterprise sign-in availability'],
  ['GET', '/management/me', 'Inspect identity and configuration key'],
  ['GET', '/management/keys', 'List identities'],
  [
    'POST',
    '/management/keys',
    'Issue a personal key',
    {
      name: 'release-manager',
      role: 'operator',
      scope: { app: 'Wallet-iOS', deployments: ['Staging'] },
    },
  ],
  ['POST', '/management/keys/{id}/rotate', 'Replace an access token'],
  ['DELETE', '/management/keys/{id}', 'Revoke access'],
  ['GET', '/management/audit', 'Read the audit log', null, { limit: 100, before: '', after: '' }],
  ['GET', '/management/projects', 'Project dashboard', undefined, { days: 7 }],
  [
    'GET',
    '/management/projects/coverage',
    'Check launches by runtime and binary version',
    undefined,
    { name: 'Wallet' },
  ],
  [
    'POST',
    '/management/projects',
    'Create a project',
    {
      name: 'Wallet',
      platforms: [
        { platform: 'ios', name: 'Wallet-iOS' },
        { platform: 'android', name: 'Wallet-Android' },
      ],
    },
  ],
  [
    'POST',
    '/management/projects/{projectId}/signing',
    'Register initial signing keys',
    { revision: 1, keys: [{ appId: 'app-id', publicKey: 'PEM' }] },
  ],
  [
    'PATCH',
    '/management/projects/{projectId}',
    'Rename a project',
    { name: 'Wallet Mobile', revision: 1 },
  ],
  [
    'POST',
    '/management/projects/{projectId}/platforms',
    'Add a platform',
    { platform: 'ios', appId: 'APP_ID', revision: 1 },
  ],
  [
    'DELETE',
    '/management/projects/{projectId}/platforms/{appId}',
    'Detach a platform',
    undefined,
    { revision: 2 },
  ],
  [
    'DELETE',
    '/management/projects/{projectId}',
    'Delete an empty project',
    undefined,
    { revision: 3 },
  ],
  ['GET', '/management/apps', 'List apps'],
  ['POST', '/management/apps', 'Create an app', { name: 'Wallet-iOS' }],
  ['DELETE', app, 'Delete an app and deployments'],
  ['GET', app + '/signing', 'Inspect release key'],
  [
    'PUT',
    app + '/signing',
    'Register a public release key',
    { publicKey: 'PUBLIC_PEM', keepPrevious: true },
  ],
  ['DELETE', app + '/signing/previous', 'Retire previous key'],
  ['DELETE', app + '/signing', 'Remove signing in compatibility mode'],
  ['GET', app + '/deployments', 'List deployments'],
  ['POST', app + '/deployments', 'Create a deployment', { name: 'Production' }],
  ['GET', dep, 'Read deployment'],
  ['DELETE', dep, 'Delete deployment'],
  ['POST', dep + '/rotate-key', 'Rotate deployment key'],
  ['PUT', dep + '/protection', 'Require a second identity', { protected: true }],
  ['GET', dep + '/history', 'Read release history', undefined, { stage: 1 }],
  [
    'POST',
    dep + '/preview',
    'Preview a release without upload',
    {
      appVersion: '1.0.x',
      runtime: 'ios-42',
      platform: 'ios',
      rollout: 10,
      sequence: 42,
      devices: [
        {
          clientUniqueId: 'synthetic-01',
          platform: 'ios',
          runtime: 'ios-42',
          appVersion: '1.0.2',
        },
      ],
    },
  ],
  [
    'GET',
    dep + '/comparison',
    'Compare release outcomes',
    null,
    { label: 'v42', baseline: 'v41', days: 7 },
  ],
  [
    'GET',
    dep + '/recovery',
    'Check recovery after a failure',
    null,
    { label: 'v42', days: 7, group: 'affected', page: 1, changes: 1 },
  ],
  ['GET', dep + '/metrics', 'Read deployment counters'],
  [
    'POST',
    dep + '/release',
    'Upload signed ZIP',
    { appVersion: '1.0.0', runtime: 'ios-42', rollout: 1 },
  ],
  [
    'PATCH',
    dep + '/release/{label}',
    'Schedule staged rollout',
    { revision: 1, automation: { ...plan, autoLimit: 25 } },
  ],
  ['POST', dep + '/release/{label}/confirm', 'Confirm the next stage', { revision: 2 }],
  [
    'POST',
    dep + '/release/{label}/review',
    'Approve exact revision',
    { decision: 'approve', revision: 2 },
  ],
  [
    'POST',
    dep + '/promote/{target}',
    'Promote latest release',
    { expectedLabel: 'v1', expectedHash: 'PACKAGE_SHA256', rollout: 1 },
  ],
  [
    'POST',
    dep + '/rollback',
    'Authorize rollback',
    { targetLabel: 'v1', expectedLabel: 'v2', proof: 'FRESH_SIGNED_JWT' },
  ],
  ['GET', dep + '/modules', 'List module runtimes'],
  ['GET', modulePath, 'Read versions and owners', null, { before: '' }],
  ['PUT', modulePath, 'Register a module policy', { revision: 0, config: modulePolicy }],
  [
    'POST',
    modulePath + '/plan',
    'Check module versions',
    { policyRevision: 1, base: 0, versions: { training: '1.0.0' } },
  ],
  [
    'POST',
    modulePath + '/artifacts/{name}',
    'Publish a signed module',
    { proof: 'TEAM_SIGNED_JWT', file: true },
  ],
  ['GET', modulePath + '/artifacts/{name}/{version}', 'Fetch a signed artifact'],
  [
    'POST',
    modulePath + '/review/{label}',
    'Review as code owner',
    { team: 'practice', revision: 1, decision: 'approve' },
  ],
  ['GET', dep + '/setting-review', 'Read settings review policy'],
  ['PUT', dep + '/setting-review', 'Require settings review', { enabled: true }],
  [
    'GET',
    dep + '/setting-changes',
    'Inspect setting history',
    null,
    { status: 'pending', key: '', before: '' },
  ],
  ['GET', dep + '/setting-changes/{change}', 'Read a settings change'],
  [
    'POST',
    dep + '/setting-changes/{change}/review',
    'Review a settings change',
    { decision: 'approve', revision: 0 },
  ],
  [
    'POST',
    dep + '/settings/{key}/restore/{change}',
    'Restore a setting snapshot',
    { revision: 2, side: 'before' },
    { requireReview: 'true' },
  ],
  ['POST', dep + '/settings/{key}/disable', 'Use the approved fallback', { revision: 1 }],
  ['GET', dep + '/settings', 'Read settings'],
  [
    'PUT',
    dep + '/settings/{key}',
    'Set a flag or JSON value',
    {
      kind: 'flag',
      value: true,
      fallback: false,
      rollout: 50,
      owner: 'Mobile',
      revision: 0,
      experiment: { goal: 'finish', minDevices: 20 },
    },
    { requireReview: '' },
  ],
  ['GET', dep + '/settings/{key}/experiment', 'Compare experiment outcomes'],
  [
    'DELETE',
    dep + '/settings/{key}',
    'Remove a setting',
    undefined,
    { revision: 1, requireReview: '' },
  ],
  ['GET', dep + '/policy', 'Read automatic stop policy'],
  [
    'PUT',
    dep + '/policy',
    'Set automatic stop policy',
    { enabled: true, minDevices: 20, failurePercent: 5, windowHours: 24 },
  ],
  ['GET', dep + '/analytics', 'Read activity and adoption', null, { days: 30, health: 1 }],
  ['GET', dep + '/integrations', 'Read notification preferences'],
  ['PUT', dep + '/integrations', 'Choose notification channels', integration],
  ['POST', dep + '/integrations/test', 'Queue a test notification', { channel: 'webhook' }],
  ['POST', dep + '/deliveries/{id}/retry', 'Retry a failed notification', {}],
  ['GET', dep + '/deliveries', 'Read delivery attempts'],
  ['GET', '/health', 'Check server and database'],
  ['GET', '/metrics', 'Scrape Prometheus metrics'],
  [
    'GET',
    '/updateCheck',
    'Check for an update (camelCase)',
    null,
    { deploymentKey: 'DEPLOYMENT_KEY', appVersion: '1.0.0' },
  ],
  ['GET', '/download/{blobId}', 'Download an archive (legacy alias)'],
  [
    'POST',
    '/reportStatus/deploy',
    'Report installation (legacy alias)',
    {
      deploymentKey: 'DEPLOYMENT_KEY',
      label: 'v1',
      status: 'DeploymentSucceeded',
      clientUniqueId: 'device-42',
    },
  ],
  [
    'POST',
    '/reportStatus/download',
    'Report download (legacy alias)',
    { deploymentKey: 'DEPLOYMENT_KEY', label: 'v1', clientUniqueId: 'device-42' },
  ],
  [
    'GET',
    '/v0.1/public/codepush/update_check',
    'Check for a legacy update',
    null,
    { deployment_key: 'DEPLOYMENT_KEY', app_version: '1.0.0' },
  ],
  ['GET', '/v0.1/public/codepush/download/{blobId}', 'Fetch a legacy ZIP'],
  [
    'POST',
    '/v0.1/public/codepush/report_status/deploy',
    'Report a legacy install',
    {
      deploymentKey: 'DEPLOYMENT_KEY',
      label: 'v1',
      status: 'DeploymentSucceeded',
      clientUniqueId: 'device-42',
    },
  ],
  [
    'POST',
    '/v0.1/public/codepush/report_status/download',
    'Report a legacy download',
    { deploymentKey: 'DEPLOYMENT_KEY', label: 'v1', clientUniqueId: 'device-42' },
  ],
];
export const routes = operations.map(([method, path, summary, body, query]) => ({
  method,
  path,
  summary,
  body,
  query,
  auth: path.startsWith('/management/') ? 'management' : path === '/metrics' ? 'metrics' : null,
  upload: path.endsWith('/release')
    ? 'archive'
    : path.endsWith('/artifacts/{name}')
      ? 'module'
      : null,
  examples: path === '/device/events' ? events : undefined,
}));
import { schemas, requestSchema, responseSchema } from './contracts.mjs';
const recoveryParams = {
  label: { type: 'string', pattern: '^v[1-9][0-9]{0,12}$' },
  days: { type: 'integer', minimum: 1, maximum: 365, default: 7 },
  group: {
    type: 'string',
    enum: ['affected', 'waiting', 'staged', 'unknown'],
    default: 'affected',
  },
  page: { type: 'integer', minimum: 1, maximum: 999999, default: 1 },
  changes: {
    type: 'integer',
    enum: [1],
    description:
      'Include recent release and settings events plus the latest reported failure. Temporal order does not establish cause.',
  },
};
const paths = {};
for (const route of routes) {
  const { path, method, summary, body, query, auth, upload } = route;
  const endpoint = (paths[path] ??= {});
  const parameters = [...path.matchAll(/{(\w+)}/g)].map(([, name]) => ({
    name,
    in: 'path',
    required: true,
    schema: { type: 'string' },
  }));
  for (const [name, example] of Object.entries(query ?? {}))
    parameters.push({
      name,
      in: 'query',
      required:
        (path === '/management/projects/coverage' && name === 'name') ||
        (path.endsWith('/recovery') && name === 'label') ||
        (path.startsWith('/management/projects/') && name === 'revision') ||
        path.includes('update_check') ||
        path === '/updateCheck',
      schema: path.endsWith('/recovery')
        ? recoveryParams[name]
        : name === 'health' && path.endsWith('/analytics')
          ? {
              type: 'integer',
              enum: [1],
              description: 'Return failure counts by distinct reporting installation.',
            }
          : path === '/management/projects' && name === 'days'
            ? { type: 'integer', enum: [1, 7, 30], default: 7 }
            : name === 'requireReview'
              ? { type: 'boolean', enum: [true] }
              : { type: typeof example === 'number' ? 'integer' : 'string' },
      ...(example !== '' && { example: name === 'requireReview' ? true : example }),
    });
  const content = upload
    ? {
        'multipart/form-data': {
          schema:
            upload === 'module'
              ? {
                  type: 'object',
                  required: ['proof'],
                  properties: {
                    proof: { type: 'string', example: 'TEAM_SIGNED_JWT' },
                    file: {
                      type: 'string',
                      format: 'binary',
                      description:
                        'UTF-8 CommonJS up to 8 MiB. Required for split mode, omitted in bundle mode.',
                    },
                  },
                }
              : {
                  type: 'object',
                  required: ['package', 'packageInfo'],
                  properties: {
                    package: { type: 'string', format: 'binary' },
                    packageInfo: {
                      type: 'string',
                      description:
                        'JSON field up to 6 MiB. For signed Hermes updates, bsdiff carries Base64 patches in proof order, skipping the inline entry. Preserve the CLI sidecar.',
                      example: JSON.stringify(body),
                    },
                  },
                },
        },
      }
    : {
        'application/json': {
          schema: requestSchema(path, method),
          ...(route.examples
            ? {
                examples: Object.fromEntries(
                  Object.entries(route.examples).map(([name, value]) => [name, { value }]),
                ),
              }
            : { example: body }),
        },
      };
  endpoint[method.toLowerCase()] = {
    summary,
    parameters,
    security: auth ? [{ [auth]: [] }] : [],
    ...(body && { requestBody: { required: true, content } }),
    responses: {
      '2XX': { description: 'Success', ...responseSchema(path, method) },
      400: { description: 'Invalid input' },
      401: { description: 'Invalid token' },
      403: { description: 'Outside role or scope' },
      ...(path.endsWith('/recovery') && {
        404: { description: 'No approved signed release in this deployment' },
      }),
      409: { description: 'Conflict or stale revision' },
    },
  };
}
export const spec = {
  openapi: '3.0.3',
  info: {
    title: 'Kivri',
    version: '1.0.0',
    license: {
      name: 'FSL-1.1-ALv2',
      url: 'https://spdx.org/licenses/FSL-1.1-ALv2.html',
    },
  },
  servers: [{ url: 'https://updates.example.org' }],
  paths,
  components: {
    schemas,
    securitySchemes: {
      management: { type: 'http', scheme: 'bearer' },
      metrics: { type: 'http', scheme: 'bearer' },
    },
  },
};
