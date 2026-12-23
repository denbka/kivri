import { createHash, createPublicKey } from 'node:crypto';

// Only throw CheckError for diagnostics that are safe to print in a CI report.
export class CheckError extends Error {}

export function check(value, message) {
  if (!value) throw new CheckError(message);
}

// Keep app and deployment names aligned with requireName on the management API.
export function validName(value) {
  return (
    typeof value === 'string' &&
    /^[\w .-]{1,100}$/.test(value) &&
    value.trim() === value &&
    value !== '.' &&
    value !== '..'
  );
}

export const releaseLabel = /^v[1-9]\d{0,12}$/;
export const runtimeId = /^[\w-][\w.-]{0,99}$/;

export function keyDigest(key) {
  return createHash('sha256')
    .update(key.export({ type: 'spki', format: 'der' }))
    .digest('hex');
}

export function publicKey(pem) {
  check(
    typeof pem === 'string' &&
      /^-----BEGIN PUBLIC KEY-----[\sA-Za-z0-9+/=]+-----END PUBLIC KEY-----$/.test(pem.trim()),
    'Expected one SPKI public key (never a private key)',
  );
  let key;
  try {
    key = createPublicKey(pem);
  } catch {
    throw new CheckError('Invalid SPKI public key');
  }
  check(
    key.asymmetricKeyType === 'rsa' && key.asymmetricKeyDetails.modulusLength >= 2048,
    'Use an RSA public key of at least 2048 bits',
  );
  return key;
}

export const publicDigest = (pem) => keyDigest(publicKey(pem));
export const publicPem = (pem) => publicKey(pem).export({ type: 'spki', format: 'pem' });

export function sensitiveName(name) {
  return /^(?:\.env.*|\.git|\.(?:kivri|rovi|now-codepush)(?:\.json(?:\..*)?)?|.*\.(?:pem|p8|p12|pfx|key|jks|keystore))$/i.test(
    name,
  );
}

const credentials = [
  'CODEPUSH_ACCESS_KEY',
  'ADMIN_ACCESS_KEY',
  'CI_ACCESS_KEY',
  'CONFIG_SIGNING_KEY_BASE64',
  'STORAGE_ENCRYPTION_KEY',
  'BACKUP_ENCRYPTION_KEY',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'OIDC_CLIENT_SECRET',
  'WEBHOOK_SECRET',
  'METRICS_TOKEN',
  'DATABASE_URL',
  'GRAFANA_ADMIN_PASSWORD',
  'POSTGRES_PASSWORD',
];
const assignment = new RegExp(
  String.raw`\b(?:${credentials.join('|')}|privateKey|accessKey|accessToken|signingSecret)["']?\s*[:=]\s*["'][^"'\s]+`,
  'i',
);

// Never include source bytes, credentials, deployment keys or user-provided filenames in diagnostics.
export function containsSecret(text) {
  return (
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text) ||
    assignment.test(text) ||
    credentials.some((name) => process.env[name]?.length >= 8 && text.includes(process.env[name]))
  );
}
