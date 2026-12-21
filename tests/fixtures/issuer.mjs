import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';

const secret = () => randomBytes(32).toString('hex');
export const clientId = 'test-client';
export const subject = 'private-test-subject';
const encode = (json) => Buffer.from(JSON.stringify(json)).toString('base64url');

export async function mockIssuer(clientSecret, callback, browserClaims) {
  if (browserClaims) {
    const target = new URL(callback);
    assert.equal(target.protocol, 'https:');
    assert.equal(target.hostname, 'localhost');
  }
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const unrelated = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'local', alg: 'RS256', use: 'sig' };
  const expected = clientId + ':' + clientSecret;
  const grants = new Map();
  function authorize(location, claims = {}, wrongKey = false) {
    // Simulate consent locally. Never follow browser redirects to a remote host.
    const url = new URL(location);
    assert.equal(url.origin + url.pathname, issuer + '/authorize');
    const q = url.searchParams;
    assert.equal(q.get('client_id'), clientId);
    assert.equal(q.get('response_type'), 'code');
    assert.equal(q.get('redirect_uri'), callback);
    assert.ok(q.get('scope').split(' ').includes('openid'));
    assert.equal(q.get('code_challenge_method'), 'S256');
    assert.equal(q.has('client_secret'), false);
    assert.equal(q.has('code_verifier'), false);
    const challenge = q.get('code_challenge'),
      nonce = q.get('nonce'),
      state = q.get('state');
    assert.match(challenge, /^[\w-]{43}$/);
    assert.ok(nonce?.length >= 16 && state?.length >= 16);
    const code = secret();
    grants.set(code, { challenge, nonce, claims, wrongKey });
    return { code, state };
  }
  let requests = 0;
  const server = createServer(async (req, res) => {
    const reply = (data, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    if (req.url === '/.well-known/openid-configuration')
      return reply({
        issuer,
        authorization_endpoint: issuer + '/authorize',
        token_endpoint: issuer + '/token',
        jwks_uri: issuer + '/jwks',
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
        token_endpoint_auth_methods_supported: ['client_secret_basic'],
        code_challenge_methods_supported: ['S256'],
      });
    if (browserClaims && req.method === 'GET' && req.url.startsWith('/authorize?')) {
      // Only the test issuer supplies consent. The browser follows both redirects.
      const grant = authorize(issuer + req.url, browserClaims());
      res.writeHead(302, {
        location: callback + '?' + new URLSearchParams(grant),
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
      });
      return res.end();
    }
    if (req.url === '/jwks') return reply({ keys: [jwk] });
    if (req.url !== '/token' || req.method !== 'POST') return reply({}, 404);
    requests++;
    let body = '';
    for await (const part of req) body += part;
    const form = new URLSearchParams(body);
    const code = form.get('code');
    const flow = grants.get(code);
    grants.delete(code);
    const verifier = form.get('code_verifier') ?? '';
    const auth = /^Basic (\S+)$/.exec(req.headers.authorization ?? '');
    const credentials = auth ? Buffer.from(auth[1], 'base64').toString() : '';
    if (
      !flow ||
      decodeURIComponent(credentials) !== expected ||
      form.get('grant_type') !== 'authorization_code' ||
      form.get('redirect_uri') !== callback ||
      !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) ||
      createHash('sha256').update(verifier).digest('base64url') !== flow.challenge
    )
      return reply({ error: 'invalid_grant' }, 400);
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      iss: issuer,
      aud: clientId,
      sub: subject,
      iat: now,
      exp: now + 600,
      nonce: flow.nonce,
      groups: ['team-a'],
      ...flow.claims,
    };
    const data = encode({ alg: 'RS256', kid: jwk.kid }) + '.' + encode(claims);
    const signature = sign(
      'RSA-SHA256',
      Buffer.from(data),
      flow.wrongKey ? unrelated : privateKey,
    );
    return reply({
      token_type: 'Bearer',
      access_token: secret(),
      expires_in: 600,
      id_token: data + '.' + signature.toString('base64url'),
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const issuer = 'http://127.0.0.1:' + server.address().port;
  return {
    issuer,
    count: () => requests,
    close: () => new Promise((resolve) => server.close(resolve)),
    authorize,
  };
}
