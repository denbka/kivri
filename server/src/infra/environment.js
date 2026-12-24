// Shared by server startup and the dependency-free deployment check.
function validEndpoint(raw, { httpsOnly = true, originOnly = false } = {}) {
  if (
    typeof raw !== 'string' ||
    !/^https?:\/\/[^/@]+(?:\/|$)/i.test(raw) ||
    /[?#\\\s]/.test(raw) ||
    !URL.canParse(raw)
  )
    return false;
  const url = new URL(raw);
  if (url.username || url.password) return false;
  if (url.protocol !== 'https:' && (httpsOnly || url.protocol !== 'http:')) return false;
  return !originOnly || raw === url.origin || raw === url.origin + '/';
}

// Compare 32-byte secrets across the representations accepted by the blob store.
function secretConflicts(env, extraNames = []) {
  const names = [
    'ADMIN_ACCESS_KEY',
    'CI_ACCESS_KEY',
    'METRICS_TOKEN',
    'WEBHOOK_SECRET',
    'STORAGE_ENCRYPTION_KEY',
    'OIDC_CLIENT_SECRET',
    'AWS_SECRET_ACCESS_KEY',
    'CONFIG_SIGNING_KEY_BASE64',
    ...extraNames,
  ];
  const seen = new Set();
  const issues = [];
  for (const name of names) {
    const value = env[name];
    if (!value) continue;
    let id = value;
    if (/^[a-f0-9]{64}$/i.test(value)) id = Buffer.from(value, 'hex').toString('base64');
    else if (/^[a-zA-Z0-9+/_-]{43}=?$/.test(value))
      id = Buffer.from(value, 'base64').toString('base64');
    if (seen.has(id)) issues.push('Use a unique secret for ' + name);
    seen.add(id);
  }
  return issues;
}

function startupProblems(env) {
  const issues = [];
  const strict = env.STRICT_DELIVERY === 'true';
  if (env.STRICT_DELIVERY !== undefined && !['true', 'false'].includes(env.STRICT_DELIVERY))
    issues.push('STRICT_DELIVERY must be true or false');

  if (
    (strict || env.PUBLIC_BASE_URL) &&
    !validEndpoint(env.PUBLIC_BASE_URL, { httpsOnly: strict })
  )
    issues.push(
      'Use a valid PUBLIC_BASE_URL without credentials, query or fragment. Strict mode requires HTTPS',
    );

  const bootstrap = env.DISABLE_BOOTSTRAP_KEY !== 'true';
  if (
    strict &&
    (!env.STORAGE_ENCRYPTION_KEY ||
      (bootstrap && !/^[!-~]{32,}$/.test(env.ADMIN_ACCESS_KEY ?? '')))
  )
    issues.push(
      'Strict delivery requires encrypted storage and an admin token of 32+ characters',
    );

  if (strict) issues.push(...secretConflicts(env));
  for (const flag of [
    'REQUIRE_SETTING_REVIEW',
    'REQUIRE_SIGNED_CONFIG',
    'DISABLE_BOOTSTRAP_KEY',
  ]) {
    if (env[flag] !== undefined && !['true', 'false'].includes(env[flag]))
      issues.push(flag + ' must be true or false');
  }
  if (
    env.REQUIRE_SIGNED_CONFIG === 'true' &&
    Boolean(env.CONFIG_SIGNING_KEY_FILE) === Boolean(env.CONFIG_SIGNING_KEY_BASE64)
  )
    issues.push('Provide exactly one configuration signing key');
  if (!bootstrap && env.ADMIN_ACCESS_KEY)
    issues.push('Remove ADMIN_ACCESS_KEY when DISABLE_BOOTSTRAP_KEY=true');
  const replica = env.S3_REPLICA_BUCKET;
  const local = env.PACKAGES_REPLICA_DIR;
  if (replica && local) issues.push('Choose one replica location');
  if (replica && (!replica.trim() || replica === env.S3_BUCKET || !env.S3_REPLICA_REGION?.trim()))
    issues.push('Use a distinct S3_REPLICA_BUCKET and specify S3_REPLICA_REGION');
  if ((replica || local) && !env.STORAGE_ENCRYPTION_KEY)
    issues.push('Replicas require encrypted storage');
  if (local && local === env.PACKAGES_DIR) issues.push('Use distinct package directories');
  if ((env.S3_REPLICA_ENDPOINT || env.S3_REPLICA_REGION || env.S3_REPLICA_PATH_STYLE) && !replica)
    issues.push('Missing S3_REPLICA_BUCKET');
  if (
    env.S3_REPLICA_ENDPOINT &&
    !validEndpoint(env.S3_REPLICA_ENDPOINT, { httpsOnly: strict || env.S3_ALLOW_HTTP !== 'true' })
  )
    issues.push('Check the replica endpoint and use HTTPS');
  if (env.S3_REPLICA_PATH_STYLE && !['true', 'false'].includes(env.S3_REPLICA_PATH_STYLE))
    issues.push('S3_REPLICA_PATH_STYLE must be true or false');
  if (replica && env.S3_REPLICA_PREFIX && !/^[\w-]+(\/[\w-]+)*$/.test(env.S3_REPLICA_PREFIX))
    issues.push('Check S3_REPLICA_PREFIX');
  const timeout = Number(env.REPLICA_READ_TIMEOUT_MS || 5000);
  if (!Number.isInteger(timeout) || timeout < 100 || timeout > 60000)
    issues.push('REPLICA_READ_TIMEOUT_MS must be 100..60000');
  const ms = Number(env.AUTOMATION_INTERVAL_MS || 60000);
  if (!Number.isInteger(ms) || ms < 1000 || ms > 3600000)
    issues.push('AUTOMATION_INTERVAL_MS must be 1000..3600000');
  if (env.PREVIEW_REACH_ENABLED && !['true', 'false'].includes(env.PREVIEW_REACH_ENABLED))
    issues.push('PREVIEW_REACH_ENABLED must be true or false');
  if (env.S3_BUCKET && env.S3_PREFIX && !/^[\w-]+(\/[\w-]+)*$/.test(env.S3_PREFIX))
    issues.push('Check S3_PREFIX. Use folder names without a leading or trailing slash');

  if (
    env.CI_ACCESS_KEY &&
    (env.CI_ACCESS_KEY === env.ADMIN_ACCESS_KEY ||
      !/^[!-~]{32,}$/.test(env.CI_ACCESS_KEY) ||
      !env.CI_APP?.trim() ||
      !env.CI_DEPLOYMENTS?.split(',').some((name) => name.trim()))
  )
    issues.push('Set a separate scoped CI key (32+ characters), CI_APP and CI_DEPLOYMENTS');

  return issues;
}

module.exports = { startupProblems, validEndpoint, secretConflicts };
