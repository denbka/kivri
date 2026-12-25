// Named schemas shared by OpenAPI clients. All references are local so the
// exported specification is usable without a running management service.
const ref = (name) => ({ $ref: '#/components/schemas/' + name });
const object = (properties, required = []) => ({
  type: 'object',
  properties,
  ...(required.length && { required }),
});
const list = (items) => ({ type: 'array', items });
const map = (additionalProperties) => ({ type: 'object', additionalProperties });
const string = { type: 'string' };
const boolean = { type: 'boolean' };
const optionalText = { type: 'string', nullable: true };
const counter = { type: 'integer', minimum: 0 };
const hash = { type: 'string', pattern: '^[a-f0-9]{64}$' };
const oneOf = (...values) => ({ type: 'string', enum: values });
const platform = oneOf('ios', 'android');
const mode = oneOf('bundle', 'split');
const team = { type: 'string', pattern: '^[a-z][a-z0-9_-]{0,62}$' };
const decision = oneOf('approve', 'reject');
const review = object({ revision: counter, decision }, ['revision', 'decision']);
const policy = object({ enabled: boolean }, ['enabled']);
const scope = object(
  {
    app: string,
    deployments: { ...list(string), minItems: 1, maxItems: 64, uniqueItems: true },
    teams: { ...list(team), minItems: 1, maxItems: 64, uniqueItems: true },
  },
  ['app', 'deployments'],
);
const moduleVersion = { name: string, version: string, hash, requires: map(string) };
const track = { runtime: string, revision: counter, head: counter, pending: optionalText };
const base = { base: counter, policyRevision: counter };
const setting = {
  kind: oneOf('flag', 'config'),
  value: {},
  fallback: {},
  enabled: boolean,
  rollout: { type: 'integer', minimum: 0, maximum: 100 },
  appVersion: string,
  description: string,
  audience: { ...map(list({})), nullable: true },
  owner: optionalText,
  expiresAt: { ...optionalText, format: 'date-time' },
  archived: boolean,
  experiment: { ...object({ goal: string, minDevices: counter }), nullable: true },
};
const snapshot = { ...object(setting), nullable: true };
const identity = {
  deploymentKey: string,
  clientUniqueId: string,
  appVersion: string,
  runtime: string,
  platform,
};
const deliveryReason = oneOf(
  'network',
  'timeout',
  'storage',
  'preparation',
  'verification',
  'expired',
);
const recoveryGroup = oneOf('affected', 'waiting', 'staged', 'unknown');
const timestamp = { type: 'string', format: 'date-time' };
const changeState = oneOf('pending', 'approved', 'rejected', 'superseded', 'disabled');

const projectLink = object({ platform, appId: string, name: string }, ['platform']);
const chooseApp = [{ required: ['appId'] }, { required: ['name'] }];
export const schemas = {
  Project: object({ id: string, name: string, revision: counter }, ['id', 'name', 'revision']),
  ProjectApp: object({
    id: string,
    name: string,
    platform: { ...platform, nullable: true, enum: ['ios', 'android', null] },
    projectId: optionalText,
    signingEnabled: boolean,
    bytes: counter,
    deployments: list(
      object({
        name: string,
        protected: boolean,
        hasReleases: boolean,
        firstReleaseAt: {
          ...optionalText,
          format: 'date-time',
          description: 'Release time when v1 is the only release in this deployment.',
        },
        recoveryStatus: {
          ...object({ label: string, affected: counter, recovered: counter }),
          description:
            'Most recently reported previous release with failures after ready during the selected period. Recovered counts distinct installations confirming a compatible signed successor.',
        },
        rolloutStatus: object({
          label: string,
          state: oneOf('paused', 'stopped', 'automatic', 'incident'),
          runtimeFailures: {
            ...counter,
            description:
              'Installations reporting a failure after ready during the selected period.',
          },
          rollout: counter,
        }),
        pendingSettings: counter,
        pendingReleases: list(object({ label: string, revision: counter })),
        series: {
          ...list(
            object({
              bucket: {
                type: 'string',
                description:
                  'UTC hour (YYYY-MM-DDTHH) for one day or UTC date (YYYY-MM-DD) for 7 or 30 days. Only intervals with reports are returned.',
              },
              installs: counter,
              failures: counter,
              downloads: counter,
            }),
          ),
          maxItems: 31,
        },
        devices: counter,
        stops: counter,
        installs: counter,
        failures: counter,
        downloads: counter,
        active: list(
          object({
            label: string,
            runtime: optionalText,
            rollout: counter,
            manualRevision: {
              ...counter,
              description:
                'Present for a partial manual rollout on the latest plain release for its runtime. Send as revision when editing.',
            },
            targeted: boolean,
          }),
        ),
        pending: counter,
        stopped: boolean,
        held: boolean,
      }),
    ),
  }),
  Dashboard: object({
    days: counter,
    asOf: string,
    projects: list(ref('Project')),
    apps: list(ref('ProjectApp')),
    capacity: { ...object({ totalBytes: counter, freeBytes: counter }), nullable: true },
  }),
  Scope: scope,
  AccessKeyInput: object(
    {
      name: string,
      role: oneOf('admin', 'viewer', 'approver', 'operator', 'ci'),
      scope: ref('Scope'),
      expiresAt: {
        ...optionalText,
        format: 'date-time',
        description: 'Future UTC instant within 90 days. Defaults to 30 days after creation.',
      },
    },
    ['name', 'role'],
  ),
  Resolve: object(
    {
      ...identity,
      settingsOnly: boolean,
      attributes: map({}),
      nonce: string,
      moduleContract: {
        type: 'string',
        description:
          'Exact host API version for a split-capable binary. Requires a fresh nonce and signed configuration.',
      },
      label: string,
      sequence: counter,
      packageHash: hash,
    },
    ['deploymentKey', 'clientUniqueId', 'appVersion'],
  ),
  BundleFile: object(
    {
      path: string,
      hash,
      size: counter,
      chunks: list(hash),
      sizes: {
        ...list({ type: 'integer', minimum: 1, maximum: 131072 }),
        description:
          'Optional byte length of each block in chunks, in order. Used only for transfer planning.',
      },
      patchHashes: {
        ...list(hash),
        maxItems: 4,
        description:
          'Available external Hermes patches. Only use descriptors in the verified release proof.',
      },
    },
    ['path', 'hash', 'size', 'chunks'],
  ),
  ResolveResult: object(
    {
      values: map({}),
      update: {
        ...object(
          {
            label: string,
            proof: {
              ...string,
              description:
                'RS256 JWT. Optional ota.bsdiff binds base SHA-256, size and patch hash or inline Base64 to the signed release.',
            },
            files: list(ref('BundleFile')),
            description: optionalText,
            isMandatory: boolean,
          },
          ['label', 'proof', 'files', 'isMandatory'],
        ),
        nullable: true,
      },
      configProof: object({ expires: counter, signature: string }, ['expires', 'signature']),
    },
    ['values', 'update'],
  ),
  DeviceEvent: object(
    {
      ...identity,
      type: {
        ...string,
        description:
          'Use runtimeFailure for an explicitly reported critical failure after ready. One per installation and signed release. No error details.',
      },
      subject: string,
      label: string,
      version: string,
      variant: string,
      revision: counter,
      bytes: {
        ...counter,
        description:
          'Patch and block payload bytes reported for this download, excluding protocol overhead.',
      },
      saved: {
        ...counter,
        description:
          'Assembled size minus payload bytes, clamped to zero. Includes binary patch savings and cache reuse.',
      },
      fallbackLabel: {
        ...string,
        pattern: '^(binary|v[1-9][0-9]{0,12})$',
        description:
          'Optional on crash. The embedded binary or earlier release that reached ready after a failed trial.',
      },
      delivery: {
        ...oneOf('waiting', 'exhausted'),
        description:
          'Only for rejected. Requires a reason. Exhausted means the second visible opening also failed.',
      },
      reason: deliveryReason,
      once: {
        ...boolean,
        description:
          'Deduplicate a launch, rejection or download receipt for the same installation, release and event kind.',
      },
      attributes: map({}),
      goal: string,
    },
    ['deploymentKey', 'clientUniqueId', 'appVersion', 'type'],
  ),
  Recovery: object(
    {
      label: string,
      days: counter,
      since: timestamp,
      until: timestamp,
      total: counter,
      affected: counter,
      delivery: counter,
      launch: counter,
      runtime: { ...counter, description: 'Installations reporting failure after ready.' },
      runtimeRecovered: {
        ...counter,
        description: 'Of those, installations that confirmed a compatible signed successor.',
      },
      recovered: counter,
      same: counter,
      newer: counter,
      previous: counter,
      confirmed: counter,
      waiting: counter,
      staged: counter,
      unknown: counter,
      group: recoveryGroup,
      page: counter,
      pageSize: counter,
      rows: { ...list(ref('RecoveryInstallation')), maxItems: 20 },
      changes: {
        ...list(
          object(
            { createdAt: timestamp, type: string, subject: string, changeId: optionalText },
            ['createdAt', 'type', 'subject'],
          ),
        ),
        maxItems: 13,
      },
    },
    [
      'label',
      'days',
      'since',
      'until',
      'total',
      'affected',
      'delivery',
      'launch',
      'runtime',
      'runtimeRecovered',
      'recovered',
      'same',
      'newer',
      'previous',
      'confirmed',
      'waiting',
      'staged',
      'unknown',
      'group',
      'page',
      'pageSize',
      'rows',
    ],
  ),
  RecoveryInstallation: object(
    {
      installation: {
        type: 'string',
        pattern: '^[a-f0-9]{12}$',
        description: 'Display code scoped to this release and deployment.',
      },
      reason: { ...oneOf(...deliveryReason.enum, 'launch', 'runtime', null), nullable: true },
      version: optionalText,
      status: oneOf('waiting', 'staged', 'same', 'newer', 'previous', 'unknown'),
      timeline: list(
        object(
          {
            at: timestamp,
            label: string,
            reason: deliveryReason,
            type: oneOf(
              'offered',
              'waiting',
              'deliveryFailed',
              'staged',
              'ready',
              'launchFailed',
              'runtimeFailure',
              'running',
              'rejected',
            ),
          },
          ['at', 'label', 'type'],
        ),
      ),
    },
    ['installation', 'reason', 'version', 'status', 'timeline'],
  ),
  ModulePolicy: object(
    {
      mode,
      platform,
      contract: string,
      hostTeam: team,
      modules: {
        ...map(object({ team, publicKey: string }, ['team', 'publicKey'])),
        maxProperties: 32,
      },
    },
    ['mode', 'platform', 'contract', 'hostTeam', 'modules'],
  ),
  ModuleTrack: object({ ...track, mode, platform, contract: string }),
  Artifact: object({
    ...moduleVersion,
    id: string,
    keyId: string,
    proof: string,
    size: counter,
    actor: string,
    createdAt: string,
    source: {
      type: 'string',
      format: 'byte',
      description: 'Base64 payload on a split artifact download only.',
    },
  }),
  Composition: object({
    ...base,
    policyHash: hash,
    mode,
    contract: string,
    hostHash: hash,
    hostTeam: team,
    changed: list(string),
    modules: list(object({ ...moduleVersion, team, publisher: string })),
    requiredTeams: list(team),
    previous: object({
      label: string,
      hostTeam: team,
      hostHash: hash,
      policyHash: hash,
      modules: list(object({ name: string, version: string, hash, team })),
    }),
    approvals: list(object({ team, actor: string })),
    rejectedTeam: team,
  }),
  Inventory: object({
    ...track,
    config: ref('ModulePolicy'),
    current: { ...object({}), nullable: true, allOf: [ref('Composition')] },
    label: optionalText,
    artifacts: list(ref('Artifact')),
    next: optionalText,
  }),
  ModuleLock: object(
    {
      policyHash: hash,
      ...base,
      app: string,
      deployment: string,
      runtime: string,
      modules: map(
        object({ version: string, hash, proofHash: hash }, ['version', 'hash', 'proofHash']),
      ),
    },
    ['app', 'deployment', 'runtime', 'base', 'policyRevision', 'policyHash', 'modules'],
  ),
  ModuleMetric: object({
    runtime: string,
    label: string,
    name: string,
    version: string,
    team,
    loads: counter,
    errors: counter,
    loadedDevices: counter,
    affectedDevices: counter,
  }),
  SettingInput: object(
    {
      ...setting,
      revision: {
        ...counter,
        description: 'Current revision, or zero for a new key. Required with review.',
      },
    },
    ['kind', 'value'],
  ),
  SettingChange: object({
    id: string,
    key: string,
    revision: counter,
    author: string,
    reviewer: optionalText,
    before: snapshot,
    after: snapshot,
    status: changeState,
    createdAt: string,
    decidedAt: optionalText,
  }),
  Review: review,
  Integrations: object({ webhook: boolean, sentry: boolean, filters: map(list(string)) }, [
    'webhook',
    'sentry',
  ]),
  Rollout: object(
    {
      enabled: boolean,
      autoLimit: {
        type: 'integer',
        minimum: 1,
        maximum: 100,
        description: 'Defaults to the first step. Higher steps require separate confirmation.',
      },
      steps: {
        ...list({ type: 'integer', minimum: 1, maximum: 100 }),
        minItems: 2,
        maxItems: 20,
        uniqueItems: true,
        description: 'Strictly increasing, ending at 100.',
      },
      intervalMinutes: {
        ...counter,
        description:
          'Wait this many minutes from the first outcomes of at least minDevices distinct installations before expanding. A stop does not wait.',
      },
      minDevices: counter,
      failurePercent: { type: 'number' },
      regression: object({
        maxFailurePp: { type: 'number' },
        sustainMinutes: counter,
        windowHours: counter,
      }),
    },
    ['enabled'],
  ),
};

export function requestSchema(path, method) {
  if (path === '/management/projects')
    return object(
      { name: string, platforms: { ...list({ ...projectLink, oneOf: chooseApp }), maxItems: 2 } },
      ['name'],
    );
  if (path === '/management/projects/{projectId}/signing')
    return object(
      {
        revision: { type: 'integer', minimum: 1 },
        keys: {
          ...list(object({ appId: string, publicKey: string }, ['appId', 'publicKey'])),
          minItems: 1,
          maxItems: 2,
        },
      },
      ['revision', 'keys'],
    );
  if (path === '/management/projects/{projectId}/platforms')
    return {
      ...object({ ...projectLink.properties, revision: counter }, ['platform', 'revision']),
      oneOf: chooseApp,
    };
  if (path === '/management/projects/{projectId}')
    return object({ name: string, revision: counter }, ['name', 'revision']);
  if (path.endsWith('/integrations')) return ref('Integrations');
  if (path.endsWith('/integrations/test')) return object({ channel: string }, ['channel']);
  if (path.endsWith('/confirm')) return object({ revision: counter }, ['revision']);
  if (path === '/management/keys') return ref('AccessKeyInput');
  if (path === '/device/resolve') return ref('Resolve');
  if (path === '/device/events') return ref('DeviceEvent');
  if (path.endsWith('/modules/{runtime}'))
    return object({ revision: counter, config: ref('ModulePolicy') }, ['revision', 'config']);
  if (path.endsWith('/plan'))
    return object({ ...base, versions: map(string) }, ['base', 'policyRevision', 'versions']);
  if (path.endsWith('/review/{label}'))
    return object(
      {
        revision: counter,
        team,
        decision: { ...oneOf('approve', 'reject'), default: 'approve' },
      },
      ['revision', 'team'],
    );
  if (path.endsWith('/review')) return ref('Review');
  if (path.endsWith('/setting-review')) return policy;
  if (path.endsWith('/settings/{key}')) return ref('SettingInput');
  if (path.endsWith('/disable')) return object({ revision: counter }, ['revision']);
  if (path.endsWith('/restore/{change}'))
    return object({ revision: counter, side: oneOf('before', 'after') }, ['revision']);
  if (path.endsWith('/preview'))
    return object({
      appVersion: string,
      runtime: string,
      proof: string,
      sequence: counter,
      platform,
      packageHash: hash,
      modulePlan: object({ graph: string, manifest: list(string) }, ['graph', 'manifest']),
    });
  if (method === 'PATCH')
    return object({
      revision: counter,
      rollout: counter,
      automation: { type: 'object', nullable: true, allOf: [ref('Rollout')] },
      description: string,
      isDisabled: boolean,
      isMandatory: boolean,
      audience: setting.audience,
    });
  return { type: 'object' };
}

export function responseSchema(path, method) {
  if (path === '/device/chunks/{hash}')
    return {
      content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } },
    };
  let schema;
  if (path === '/device/resolve') schema = ref('ResolveResult');
  if (path === '/management/me')
    schema = object({
      id: string,
      name: string,
      role: string,
      scope,
      deviceServer: optionalText,
      configKeyId: optionalText,
      configPublicKey: optionalText,
    });
  if (path === '/management/projects/{projectId}/signing')
    schema = object({ registered: { type: 'integer', minimum: 1, maximum: 2 } }, ['registered']);
  else if (path.startsWith('/management/projects'))
    schema =
      method === 'GET'
        ? ref('Dashboard')
        : method === 'DELETE' && path.endsWith('{projectId}')
          ? object({ deleted: boolean })
          : ref('Project');
  if (path.endsWith('/integrations'))
    schema = object({
      webhook: boolean,
      sentry: boolean,
      routes: list(
        object({
          name: string,
          type: string,
          enabled: boolean,
          available: boolean,
          events: list(string),
          choices: list(string),
        }),
      ),
    });
  if (path.endsWith('/confirm'))
    schema = object({ revision: counter, next: counter, expiresAt: string });
  if (path.endsWith('/integrations/test') || path.endsWith('/retry'))
    schema = object({ id: string, status: string });
  if (path.endsWith('/deliveries'))
    schema = list(
      object({
        id: string,
        channel: string,
        type: string,
        status: string,
        attempts: counter,
        createdAt: string,
        lastError: optionalText,
      }),
    );
  if (path.endsWith('/modules')) schema = list(ref('ModuleTrack'));
  if (path.endsWith('/modules/{runtime}')) schema = ref('Inventory');
  if (path.endsWith('/plan')) schema = ref('ModuleLock');
  if (path.includes('/artifacts/')) schema = ref('Artifact');
  if (path.endsWith('/review/{label}'))
    schema = object({
      label: string,
      revision: counter,
      approvals: list(object({ team, actor: string })),
      rejectedTeam: team,
    });
  if (path.endsWith('/setting-review')) schema = object({ enabled: boolean, locked: boolean });
  if (path.endsWith('/setting-changes'))
    schema = object({ items: list(ref('SettingChange')), next: optionalText });
  if (
    path.endsWith('/setting-changes/{change}') ||
    path.endsWith('/setting-changes/{change}/review')
  )
    schema = ref('SettingChange');
  if (path.endsWith('/recovery')) schema = ref('Recovery');
  if (path.endsWith('/analytics'))
    schema = object({
      days: counter,
      health: {
        ...list(object({ label: string, devices: counter, failed: counter })),
        description:
          'With health=1, unique installations with an outcome and those with a failure. A failure takes precedence over success.',
      },
      modules: list(ref('ModuleMetric')),
    });
  if (method === 'GET' && path.endsWith('/history'))
    schema = list(
      object({
        label: string,
        runtime: optionalText,
        revision: counter,
        approval: string,
        runtimeFailures: {
          ...counter,
          description:
            'With stage=1, distinct installations reporting a failure after ready for this release across retained history. Omitted if none.',
        },
        stageReport: {
          ...object({
            until: { ...string, format: 'date-time' },
            devices: counter,
            observed: {
              ...counter,
              description:
                'Distinct installations whose first outcome in this stage is at least intervalMinutes old.',
            },
            failed: counter,
            downloads: counter,
          }),
          description:
            'With stage=1, latest automatic stage totals through the stop or query time. Devices are distinct reporting installations.',
        },
        composition: { type: 'object', nullable: true, allOf: [ref('Composition')] },
      }),
    );
  return schema ? { content: { 'application/json': { schema } } } : {};
}
