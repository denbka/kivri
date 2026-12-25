import { createHash, createPublicKey } from 'node:crypto';
import signing from '../server/src/infra/config-key.js';
import { parseArgs, parseEnv } from 'node:util';
import { ProfileError, readInput, matchLatest } from './profile-input.mjs';
import { loadHost, inspectHost } from './host-profile.mjs';
import alerts from '../server/src/infra/alerts.js';
import environment from '../server/src/infra/environment.js';
import { sqlitePath } from '../infra/images/sqlite.cjs';

const { validEndpoint, startupProblems, secretConflicts } = environment;
const hex = /^[a-f0-9]{64}$/i;
const token = /^[!-~]{32,}$/;

function confirmConfigKey(key, file, errors) {
  const pub = createPublicKey(key);
  try {
    const supplied = readInput(file, 65536).trim().replaceAll('\r\n', '\n');
    // createPublicKey also accepts private keys and the first key in a list.
    // Require precisely the public PEM that can be shared with the mobile app.
    if (supplied !== pub.export({ type: 'spki', format: 'pem' }).trim()) throw Error();
  } catch {
    errors.push('Use the single matching public configuration key in SPKI PEM format');
    return;
  }
  return createHash('sha256')
    .update(pub.export({ type: 'spki', format: 'der' }))
    .digest('hex')
    .slice(0, 16);
}

function checkKeys(env, errors, warnings, publicFile, restricted) {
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
      warnings.push(
        'Confirm a read-only CONFIG_SIGNING_KEY_FILE mount at the checked path in the API container',
      );
    }
    const privateMount = (path) => Buffer.from(readInput(path, 65536, true));
    const { key, pem } = signing.configKey(file, encoded, restricted ? privateMount : undefined);
    errors.push(
      ...secretConflicts({ ...env, CONFIG_SIGNING_KEY_BASE64: pem.toString('base64') }, [
        'BACKUP_ENCRYPTION_KEY',
        'POSTGRES_PASSWORD',
        'GRAFANA_ADMIN_PASSWORD',
      ]),
    );
    if (publicFile !== undefined) return confirmConfigKey(key, publicFile, errors);
  } catch {
    errors.push(
      'Use one readable RSA config key (2048+ bits) in PKCS#8 or PKCS#1 PEM format. Check mounted paths inside the container' +
        (file && restricted
          ? '. Require a private file owned by this account without links (0600)'
          : ''),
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
    try {
      sqlitePath(database);
    } catch {
      errors.push('Use an absolute SQLite DATABASE_URL under file:/data/ shared with backups');
    }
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
  if (env.BACKUP_TMPFS_SIZE && !/^[1-9]\d{0,8}[mg]$/.test(env.BACKUP_TMPFS_SIZE))
    errors.push('Set BACKUP_TMPFS_SIZE to a positive size such as 512m or 2g');
  if (!restricted && !identity) {
    warnings.push('Verify that UID:GID 1000:1000 can write to data and backup directories');
    return;
  }
  const nonRoot =
    /^[1-9]\d{0,9}:[1-9]\d{0,9}$/.test(identity ?? '') &&
    identity.split(':').every((id) => Number(id) < 4294967295);
  if (!nonRoot) errors.push('Set CODEPUSH_RUN_AS to a non-root numeric UID:GID');
  warnings.push(
    'Use docker-compose.restricted.yml to require an explicit owner and verify writable mounts and backup scratch capacity at runtime',
  );
}

function snapshotReport(file, provider, directory) {
  const report = JSON.parse(readInput(file, 16384));
  if (
    report.ok !== true ||
    report.action !== 'verify' ||
    typeof report.archiveSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(report.archiveSha256) ||
    report.inventory !== true ||
    report.provider !== provider
  )
    throw Error();
  for (const name of [
    'ageSeconds',
    'databaseBytes',
    'objectBytes',
    'objects',
    'scratchMinBytes',
  ]) {
    if (!Number.isSafeInteger(report[name]) || report[name] < 0) throw Error();
  }
  const { databaseBytes, objectBytes, scratchMinBytes } = report;
  if (!databaseBytes || scratchMinBytes < 2 * (databaseBytes + objectBytes)) throw Error();
  const timestamp = (value) => {
    const time = Date.parse(value);
    if (!Number.isFinite(time) || new Date(time).toISOString() !== value) throw Error();
    return time;
  };
  const started = timestamp(report.snapshotStartedAt);
  const checked = timestamp(report.checkedAt);
  if (directory) matchLatest(directory, report.archiveSha256);
  const now = Date.now();
  if (
    checked < started ||
    checked > now ||
    report.ageSeconds !== Math.ceil((checked - started) / 1000)
  )
    throw Error();
  return {
    ageSeconds: Math.ceil((now - started) / 1000),
    ...(directory && { latestMatched: true }),
    scratchMinBytes,
    objects: report.objects,
  };
}

// Offline planning only. The restore job must authenticate the selected file
// and repeat the age check at the destination before it writes anything.
function checkRecovery(env, bundled, values, errors, warnings) {
  const raw = values['rpo-seconds'];
  let rpo;
  if (raw !== undefined) {
    rpo = Number(raw);
    if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(rpo)) {
      errors.push('Use a positive whole number for --rpo-seconds');
      return;
    }
    const interval = Number(env.BACKUP_INTERVAL_SECONDS || 86400);
    if (interval >= rpo)
      errors.push(
        'Keep BACKUP_INTERVAL_SECONDS below the recovery point budget. Allow time to copy and transfer each backup',
      );
    else
      warnings.push(
        'Measure backup duration and off-host transfer within the remaining ' +
          (rpo - interval) +
          ' seconds',
      );
  }
  if (values['backup-report'] === undefined) return;
  let report;
  try {
    report = snapshotReport(
      values['backup-report'],
      bundled ? 'postgresql' : env.DATABASE_PROVIDER || 'sqlite',
      values.host ? env.BACKUP_DIR : undefined,
    );
  } catch (error) {
    if (error instanceof ProfileError) {
      errors.push(error.message);
      return;
    }
    errors.push(
      'Supply a successful backup verify --json report with a known snapshot time from this database provider',
    );
    return;
  }
  if (rpo !== undefined && report.ageSeconds > rpo)
    errors.push('The verified snapshot now exceeds --rpo-seconds');
  const size = env.BACKUP_TMPFS_SIZE || '1g';
  const limit = Number(size.slice(0, -1)) * (size.endsWith('g') ? 1024 : 1) * 1024 * 1024;
  if (report.scratchMinBytes >= limit)
    errors.push(
      'Increase BACKUP_TMPFS_SIZE above the measured minimum and allow space for growth',
    );
  warnings.push(
    'Use a trusted report. Restore with --match-report and repeat the age check on the actual restore target',
  );
  return report;
}

function check(env, bundled, restricted, values) {
  const errors = startupProblems(env);
  const warnings = [];
  if (env.STRICT_DELIVERY !== 'true') errors.push('Set STRICT_DELIVERY=true');
  if (env.REQUIRE_SETTING_REVIEW !== 'true') errors.push('Set REQUIRE_SETTING_REVIEW=true');
  if (env.REQUIRE_SIGNED_CONFIG !== 'true') errors.push('Set REQUIRE_SIGNED_CONFIG=true');
  if (!validEndpoint(env.PUBLIC_BASE_URL, { originOnly: true }))
    errors.push('Set PUBLIC_BASE_URL to the HTTPS device origin');
  if (env.BIND_ADDRESS && env.BIND_ADDRESS !== '127.0.0.1')
    errors.push('Bind the Compose API to 127.0.0.1 behind the proxy');

  const configKeyId = checkKeys(env, errors, warnings, values['config-public-key'], restricted);
  checkIdentity(env, errors);
  checkIntegrations(env, errors);
  try {
    alerts.alertDestinations(env, true);
  } catch {
    errors.push('Check ALERT_DESTINATIONS names, scope, HTTPS URLs and separate credentials');
  }

  checkDatabase(env, bundled, errors, warnings);
  checkContainerUser(env, restricted, errors, warnings);
  const backup = checkRecovery(env, bundled, values, errors, warnings);
  return {
    ok: errors.length === 0,
    errors: [...new Set(errors)],
    warnings,
    ...(configKeyId && { configKeyId }),
    ...(backup && { backup }),
  };
}

let result;
let json = process.argv.includes('--json');
try {
  const { values, tokens } = parseArgs({
    tokens: true,
    options: {
      host: { type: 'string' },
      running: { type: 'boolean' },
      images: { type: 'string' },
      pin: { type: 'string' },
      'env-file': { type: 'string' },
      'config-public-key': { type: 'string' },
      'backup-report': { type: 'string' },
      'rpo-seconds': { type: 'string' },
      'bundled-postgres': { type: 'boolean' },
      restricted: { type: 'boolean' },
      json: { type: 'boolean' },
    },
  });
  if (tokens.length !== Object.keys(values).length)
    throw new ProfileError('Use each option only once.');
  if ('host' in values) {
    const host = loadHost(values);
    result = check(host.env, !host.sqlite, true, {
      ...values,
      'config-public-key': host.publicKey,
    });
    if (result.ok) result.host = await inspectHost(host, values);
  } else {
    if (values.running) throw new ProfileError('Use --running only with a prepared --host.');
    if ('images' in values || 'pin' in values)
      throw new ProfileError('Use --images and --pin only with --host.');
    const file = values['env-file'];
    const env =
      file === undefined
        ? process.env
        : parseEnv(readInput(file, 1024 * 1024, values.restricted));
    result = check(env, values['bundled-postgres'], values.restricted, values);
  }
} catch (error) {
  // Avoid including file names, URLs or PEM parsing details in CI logs.
  result = {
    ok: false,
    errors: [
      error instanceof ProfileError
        ? error.message
        : 'Check arguments, URLs and access to the explicit regular environment file (up to 1 MiB)',
    ],
    warnings: [],
  };
}

if (json) console.log(JSON.stringify(result));
else {
  if (result.host) {
    const { provider, services, ports, monitoring, platform } = result.host;
    console.log(
      'Verified ' +
        provider +
        ' · ' +
        services +
        ' services · ' +
        ports +
        ' loopback ports · ' +
        monitoring +
        ' monitoring',
    );
    if (platform) console.log('Six locally loaded image IDs matched ' + platform);
    if (result.host.running)
      console.log(
        'Matched ' +
          result.host.running +
          ' running containers · ' +
          result.host.healthy +
          ' with passing Docker health checks',
      );
  }
  if (result.configKeyId) console.log('Configuration key ID: ' + result.configKeyId);
  if (result.backup)
    console.log(
      'Backup age ' +
        result.backup.ageSeconds +
        ' s · ' +
        result.backup.objects +
        ' objects · scratch above ' +
        result.backup.scratchMinBytes +
        ' bytes',
    );
  for (const error of result.errors) console.log('FAIL  ' + error);
  for (const warning of result.warnings) console.log('CHECK ' + warning);
  console.log(
    !result.ok
      ? 'Configuration blocked.'
      : result.host?.running
        ? 'Local containers matched. Verify routing, authentication and recovery separately.'
        : 'Local configuration passed. Verify the live deployment separately.',
  );
}
if (!result.ok) process.exitCode = 1;
