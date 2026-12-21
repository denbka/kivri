import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { createFcmRelay } from '../infra/push/fcm.mjs';

const secret = randomBytes(32).toString('hex');
const token = randomBytes(32).toString('hex');
const scope = { app: 'Demo-iOS', deployment: 'Canary' };
const event = { ...scope, type: 'approved', eventId: 'release-1', subject: 'v1' };
const config = {
  ...scope,
  secret,
  projectId: 'demo-project',
  topic: 'demo-ios-canary',
  getAccessToken: async () => token,
  fetch: async () => {
    throw Error('Unexpected request');
  },
};

function webhook(data = event, offset = 0) {
  const timestamp = String(Math.floor(Date.now() / 1000) + offset);
  const body = typeof data === 'string' ? data : JSON.stringify(data);
  const signature = createHmac('sha256', secret)
    .update(timestamp + '.' + body)
    .digest('hex');
  return new Request('https://example.invalid/hooks', {
    method: 'POST',
    body,
    headers: { 'x-now-timestamp': timestamp, 'x-now-signature': 'sha256=' + signature },
  });
}

// E2E PUSH-01
test('relay rejects forged, expired, malformed and misrouted events before fetching credentials', async () => {
  let tokens = 0;
  const relay = createFcmRelay({ ...config, getAccessToken: () => ++tokens });
  const tampered = webhook({ ...event, subject: 'v2' });
  tampered.headers.set('x-now-signature', webhook().headers.get('x-now-signature'));
  const truncated = webhook();
  truncated.headers.set('x-now-signature', 'sha256=deadbeef');
  for (const [request, status] of [
    [new Request('https://example.invalid'), 405],
    [tampered, 401],
    [truncated, 401],
    [webhook(event, -301), 401],
    [webhook(event, 310), 401],
    [webhook('incomplete'), 400],
    [webhook('x'.repeat(16385)), 413],
    [webhook({ ...event, eventId: null }), 400],
    [webhook({ ...event, app: 'Demo-Android' }), 403],
    [webhook({ ...event, deployment: 'Production' }), 403],
    [webhook({ ...event, type: 'test' }), 204],
    [webhook({ ...event, type: 'stageConfirmed' }), 204],
    [webhook({ ...event, type: 'crash' }), 204],
  ]) {
    assert.equal((await relay(request)).status, status);
  }
  assert.equal(tokens, 0);
  for (const invalid of [
    { secret: '' },
    { app: '' },
    { topic: '/topics/private' },
    { projectId: '../other' },
    { getAccessToken: undefined },
  ]) {
    assert.throws(() => createFcmRelay({ ...config, ...invalid }), /configuration/);
  }
});

// E2E PUSH-02
test('relay sends a fixed silent FCM hint and coalesces in-flight and completed delivery retries', async () => {
  const requests = [];
  const relay = createFcmRelay({
    ...config,
    fetch: async (url, init) => {
      requests.push({ url, ...init });
      await new Promise((resolve) => setImmediate(resolve));
      return Response.json({ name: 'accepted' });
    },
  });
  const request = () =>
    webhook({ ...event, topic: 'other', variant: 'reviewer', url: 'https://other.invalid' });
  const results = await Promise.all([relay(request()), relay(request())]);
  assert.deepEqual(
    results.map((result) => result.status),
    [204, 204],
  );
  assert.equal((await relay(request())).status, 204);
  assert.equal(requests.length, 1);
  const { url, method, redirect, signal, headers, body } = requests[0];
  assert.equal(url, 'https://fcm.googleapis.com/v1/projects/demo-project/messages:send');
  assert.equal(method, 'POST');
  assert.equal(redirect, 'error');
  assert(signal instanceof AbortSignal);
  assert(headers.authorization === 'Bearer ' + token);
  const { message } = JSON.parse(body);
  const expires = message.apns.headers['apns-expiration'];
  assert(Math.abs(Number(expires) - Date.now() / 1000 - 3600) < 10);
  assert.deepEqual(message, {
    topic: config.topic,
    data: { type: 'nowpush.update' },
    android: { priority: 'NORMAL', collapse_key: 'nowpush.update', ttl: '3600s' },
    apns: {
      headers: {
        'apns-push-type': 'background',
        'apns-priority': '5',
        'apns-collapse-id': 'nowpush.update',
        'apns-expiration': expires,
      },
      payload: { aps: { 'content-available': 1 } },
    },
  });
  for (const type of ['Upload', 'Promote', 'Rollback', 'releaseEdited', 'stageAdvanced']) {
    assert.equal((await relay(webhook({ ...event, type, eventId: type }))).status, 204);
  }
  assert.equal(requests.length, 6);
});

// E2E PUSH-03
test('relay allows retries on token, transport and FCM failures without leaking diagnostics', async (t) => {
  const timeout = new AbortController();
  t.mock.method(AbortSignal, 'timeout', () => timeout.signal);
  const stalled = createFcmRelay({
    ...config,
    getAccessToken: () => {
      timeout.abort();
      return new Promise(() => {});
    },
  });
  assert.equal((await stalled(webhook())).status, 503);
  t.mock.restoreAll();

  let tokens = 0;
  let sends = 0;
  const relay = createFcmRelay({
    ...config,
    getAccessToken: () => (++tokens === 1 ? undefined : token),
    fetch: async () => {
      if (++sends === 1) throw Error('transport failed');
      return new Response('private response', { status: sends === 2 ? 429 : 200 });
    },
  });
  for (const status of [503, 503, 503, 204, 204]) {
    const response = await relay(webhook());
    assert.equal(response.status, status);
    assert.equal(await response.text(), '');
  }
  assert.equal(tokens, 4);
  assert.equal(sends, 3);
});
