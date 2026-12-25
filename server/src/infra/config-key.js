const { createPrivateKey } = require('node:crypto');
const { readFileSync, statSync } = require('node:fs');

function readMount(file) {
  // Container secret mounts may rotate through a symlink.
  const stat = statSync(file);
  if (!stat.isFile() || stat.size > 65536) throw Error();
  return readFileSync(file);
}

function decode(value) {
  if (typeof value !== 'string' || value.length > 131072) throw Error();
  const base64 = value.replace(/[ \t\r\n]/g, '');
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.toString('base64') !== base64) throw Error();
  return bytes;
}

// OpenSSL can select just the first key in a PEM bundle. During rotation the
// operator and the runtime must agree on one explicit configuration key.
function configKey(file, encoded, read = readMount) {
  try {
    if (Boolean(file) === Boolean(encoded)) throw Error();
    const pem = file ? read(file) : decode(encoded);
    if (!pem.length || pem.length > 65536) throw Error();
    const lines = pem.toString('utf8').trim().split(/\r?\n/);
    const header = lines.shift();
    if (header !== '-----BEGIN PRIVATE KEY-----' && header !== '-----BEGIN RSA PRIVATE KEY-----')
      throw Error();
    if (lines.pop() !== header.replace('BEGIN', 'END')) throw Error();
    const der = decode(lines.join(''));
    const type = header.includes('RSA') ? 'pkcs1' : 'pkcs8';
    const key = createPrivateKey(pem);
    if (key.asymmetricKeyType !== 'rsa' || !(key.asymmetricKeyDetails.modulusLength >= 2048))
      throw Error();
    if (!key.export({ type, format: 'der' }).equals(der)) throw Error();
    return { key, pem };
  } catch {
    throw Error('Use one readable RSA config key (2048+ bits) in PKCS#8 or PKCS#1 PEM format');
  }
}

module.exports = { configKey };
