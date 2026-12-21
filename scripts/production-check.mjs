import { createPrivateKey } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { parseArgs, parseEnv } from 'node:util';
import alerts from '../server/src/infra/alerts.js';
import environment from '../server/src/infra/environment.js';

const { validEndpoint, startupProblems, secretConflicts } = environment;
const hex = /^[a-f0-9]{64}$/i;
const token = /^[!-~]{32,}$/;

function checkKeys(env, errors, warnings) {
  const storage = env.STORAGE_ENCRYPTION_KEY ?? '';
  const backup = env.BACKUP_ENCRYPTION_KEY ?? '';
  const raw = Buffer.from(storage, hex.test(storage) ? 'hex' : 'base64');
  if (raw.length !== 32 || (!hex.test(storage) && raw.toString('base64') !== storage))
    errors.push('Set STORAGE_ENCRYPTION_KEY to 32 bytes encoded as hex or base64');
  if (!hex.test(backup))
    errors.push('Set a separate 32-byte hex BACKUP_ENCRYPTION_KEY for the backup profile');

  const file = env.CONFIG_SIGNING_KEY_FILE;
  const encoded = env.CONFIG_SIGNING_KEY_BASE64;
  if (Boolean(file) === Boolean(encoded)) {
    errors.push('Choose exactly one CONFIG_SIGNING_KEY_FILE or CONFIG_SIGNING_KEY_BASE64');
    return;
  }
  try {
    if (file) {
      const stat = statSync(file);
      if (!stat.isFile() || stat.size > 65536) throw new Error();
      warnings.push(
        'Confirm a read-only CONFIG_SIGNING_KEY_FILE mount at the checked path in the API container',
      );
    }
    const pem = file ? readFileSync(file) : Buffer.from(encoded, 'base64');
    const key = createPrivateKey(pem);
    if (key.asymmetricKeyType !== 'rsa' || !(key.asymmetricKeyDetails.modulusLength >= 2048))
      throw new Error();
    errors.push(
      ...secretConflicts({ ...env, CONFIG_SIGNING_KEY_BASE64: pem.toString('base64') }, [
        'BACKUP_ENCRYPTION_KEY',
        'POSTGRES_PASSWORD',
        'GRAFANA_ADMIN_PASSWORD',
      ]),
    );
  } catch {
    errors.push(
      'Check the readable RSA config key (2048+ bits) in this runtime. Check mounted paths inside the container',
    );
  }
}

function checkIdentity(env, errors) {
  const {
    OIDC_ISSUER: issuer,
    OIDC_ADMIN_ORIGIN: admin,
    OIDC_CLIENT_ID: id,
    OIDC_CLIENT_SECRET: secret,
    OIDC_GROUP_ROLES: mapping,
  } = env;
  if (![issuer, admin, id, secret, mapping].some(Boolean)) return;

  if (
    !validEndpoint(issuer) ||
    !validEndpoint(admin, { originOnly: true }) ||
    admin.endsWith('/') ||
    !id?.trim() ||
    !secret ||
    secret.trim().length < 32 ||
    new URL(admin).origin ===
      (validEndpoint(env.PUBLIC_BASE_URL) && new URL(env.PUBLIC_BASE_URL).origin)
  )
    errors.push(
      'Check OIDC credentials (32+ character client secret), issuer and a separate HTTPS admin origin without a trailing slash',
    );

  try {
    const roles = JSON.parse(mapping);
    if (
      !roles ||
      typeof roles !== 'object' ||
      Array.isArray(roles) ||
      !Object.keys(roles).length ||
      !Object.entries(roles).every(([group, grant]) => {
        if (!group.trim()) return false;
        if (typeof grant === 'string')
          return ['viewer', 'operator', 'approver', 'admin'].includes(grant);
        const scope = grant?.scope;
        const name = (v) =>
          typeof v === 'string' &&
          v &&
          v.trim() === v &&
          v.length <= 128 &&
          !/[\x00-\x1f/\\]/.test(v);
        const list = (items, valid) =>
          Array.isArray(items) &&
          items.length > 0 &&
          items.length <= 64 &&
          items.every(valid) &&
          new Set(items).size === items.length;
        return (
          scope &&
          ['viewer', 'operator', 'approver'].includes(grant.role) &&
          Object.keys(grant).every((k) => ['role', 'scope'].includes(k)) &&
          Object.keys(scope).every((k) => ['app', 'deployments', 'teams'].includes(k)) &&
          name(scope.app) &&
          list(scope.deployments, name) &&
          (scope.teams === undefined ||
            list(scope.teams, (v) => typeof v === 'string' && /^[a-z][a-z0-9_-]{0,62}$/.test(v)))
        );
      })
    )
      throw new Error();
  } catch {
    errors.push('Provide a valid OIDC_GROUP_ROLES map');
  }
}

function checkIntegrations(env, errors) {
  if (!token.test(env.METRICS_TOKEN ?? ''))
    errors.push('Set METRICS_TOKEN to at least 32 characters');
  if (!token.test(env.GRAFANA_ADMIN_PASSWORD ?? ''))
    errors.push('Set GRAFANA_ADMIN_PASSWORD to at least 32 characters for monitoring');
  if (env.WEBHOOK_URL || env.WEBHOOK_SECRET) {
    if (!validEndpoint(env.WEBHOOK_URL) || !token.test(env.WEBHOOK_SECRET ?? ''))
      errors.push(
        'Set an HTTPS WEBHOOK_URL and a separate WEBHOOK_SECRET of at least 32 characters',
      );
  }
  if (env.SENTRY_DSN) {
    const url = URL.canParse(env.SENTRY_DSN) && new URL(env.SENTRY_DSN);
    if (
      !url ||
      url.protocol !== 'https:' ||
      !url.username ||
      url.password ||
      url.hash ||
      !/\/\d+$/.test(url.pathname)
    )
      errors.push('Check the HTTPS SENTRY_DSN');
  }
  if ((env.CI_APP || env.CI_DEPLOYMENTS) && !env.CI_ACCESS_KEY)
    errors.push('Complete the scoped CI configuration');
  if (
    (env.S3_ALLOW_HTTP && env.S3_ALLOW_HTTP !== 'false') ||
    (env.S3_ENDPOINT && (!env.S3_BUCKET?.trim() || !validEndpoint(env.S3_ENDPOINT)))
  )
    errors.push('Check the S3 bucket and HTTPS endpoint. Disable S3_ALLOW_HTTP');
  if (env.S3_PATH_STYLE && !['true', 'false'].includes(env.S3_PATH_STYLE))
    errors.push('S3_PATH_STYLE must be true or false');
  if (Boolean(env.AWS_ACCESS_KEY_ID) !== Boolean(env.AWS_SECRET_ACCESS_KEY))
    errors.push('Provide the AWS credential pair or use a workload identity');
}

function checkDatabase(env, bundled, errors, warnings) {
  const interval = Number(env.BACKUP_INTERVAL_SECONDS || 86400);
  const keep = Number(env.BACKUP_KEEP || 7);
  if (
    !Number.isSafeInteger(keep) ||
    keep < 1 ||
    !Number.isSafeInteger(interval) ||
    interval < 60 ||
    interval > 2147483
  )
    errors.push(
      'Set BACKUP_KEEP to a positive integer and BACKUP_INTERVAL_SECONDS to 60..2147483',
    );

  if (bundled) {
    // docker-compose.postgres.yml replaces both the build argument and datasource.
    if (!/^[\w.~-]{32,}$/.test(env.POSTGRES_PASSWORD ?? ''))
      errors.push('Set POSTGRES_PASSWORD to 32+ URL-safe characters for bundled PostgreSQL');
    warnings.push(
      'Bundled PostgreSQL replaces DATABASE_PROVIDER and DATABASE_URL. Keep its database network private',
    );
    return;
  }
  const provider = env.DATABASE_PROVIDER || 'sqlite';
  const database =
    env.DATABASE_URL ||
    (provider === 'sqlite' ? 'file:/data/codepush.db?connection_limit=1' : '');
  const url = URL.canParse(database) ? new URL(database) : null;
  if (provider === 'sqlite') {
    // Both the API and backup containers share only /data.
    if (
      !url ||
      !/^file:\/(?:\/\/)?data\//.test(database) ||
      url.hostname ||
      url.hash ||
      !url.pathname.startsWith('/data/') ||
      url.pathname.endsWith('/') ||
      /%2f|%5c/i.test(url.pathname)
    )
      errors.push('Use an absolute SQLite DATABASE_URL under file:/data/ shared with backups');
    warnings.push('Measure SQLite write latency and plan capacity before sending traffic');
  } else if (
    provider !== 'postgresql' ||
    !/^postgres(ql)?:\/\//.test(database) ||
    !url?.hostname ||
    !/^\/[^/]+$/.test(url.pathname) ||
    url.hash
  ) {
    errors.push(
      'Check DATABASE_PROVIDER and provide a PostgreSQL DATABASE_URL with a host and database name',
    );
  } else {
    warnings.push(
      'Verify PostgreSQL transport and certificate validation in the deployed network',
    );
  }
  if (url?.searchParams.has('schema') && url.searchParams.get('schema') !== 'public')
    errors.push('The reference backup job requires the public schema');
}

function checkContainerUser(env, restricted, errors, warnings) {
  const identity = env.CODEPUSH_RUN_AS;
  if (!restricted && !identity) return;
  const nonRoot =
    /^[1-9]\d{0,9}:[1-9]\d{0,9}$/.test(identity ?? '') &&
    identity.split(':').every((id) => Number(id) < 4294967295);
  if (!nonRoot) errors.push('Set CODEPUSH_RUN_AS to a non-root numeric UID:GID');
  if (env.BACKUP_TMPFS_SIZE && !/^[1-9]\d{0,8}[mg]$/.test(env.BACKUP_TMPFS_SIZE))
    errors.push('Set BACKUP_TMPFS_SIZE to a positive size such as 512m or 2g');
  warnings.push(
    'Include docker-compose.restricted.yml and verify writable mounts and backup scratch capacity at runtime',
  );
}

function check(env, bundled, restricted) {
  const errors = startupProblems(env);
  const warnings = [];
  if (env.STRICT_DELIVERY !== 'true') errors.push('Set STRICT_DELIVERY=true');
  if (env.REQUIRE_SETTING_REVIEW !== 'true') errors.push('Set REQUIRE_SETTING_REVIEW=true');
  if (env.REQUIRE_SIGNED_CONFIG !== 'true') errors.push('Set REQUIRE_SIGNED_CONFIG=true');
  if (!validEndpoint(env.PUBLIC_BASE_URL, { originOnly: true }))
    errors.push('Set PUBLIC_BASE_URL to the HTTPS device origin');
  if (env.BIND_ADDRESS && env.BIND_ADDRESS !== '127.0.0.1')
    errors.push('Bind the Compose API to 127.0.0.1 behind the proxy');

  checkKeys(env, errors, warnings);
  checkIdentity(env, errors);
  checkIntegrations(env, errors);
  try {
    alerts.alertDestinations(env, true);
  } catch {
    errors.push('Check ALERT_DESTINATIONS names, scope, HTTPS URLs and separate credentials');
  }

  checkDatabase(env, bundled, errors, warnings);
  checkContainerUser(env, restricted, errors, warnings);
  return { ok: errors.length === 0, errors: [...new Set(errors)], warnings };
}

let result;
let json = process.argv.includes('--json');
try {
  const { values } = parseArgs({
    options: {
      'env-file': { type: 'string' },
      'bundled-postgres': { type: 'boolean' },
      restricted: { type: 'boolean' },
      json: { type: 'boolean' },
    },
  });
  const file = values['env-file'];
  const env = file === undefined ? process.env : parseEnv(readFileSync(file, 'utf8'));
  result = check(env, values['bundled-postgres'], values.restricted);
} catch {
  // Avoid including file names, URLs or PEM parsing details in CI logs.
  result = {
    ok: false,
    errors: ['Check arguments, URLs and access to the explicit environment file'],
    warnings: [],
  };
}

if (json) console.log(JSON.stringify(result));
else {
  for (const error of result.errors) console.log('FAIL  ' + error);
  for (const warning of result.warnings) console.log('CHECK ' + warning);
  console.log(
    result.ok
      ? 'Local configuration passed. Verify the live deployment separately.'
      : 'Configuration blocked.',
  );
}
if (!result.ok) process.exitCode = 1;
