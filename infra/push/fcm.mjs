import { createHmac, timingSafeEqual } from 'node:crypto';

const releaseEvents = new Set([
  'Upload',
  'Promote',
  'Rollback',
  'approved',
  'releaseEdited',
  'stageAdvanced',
]);
const reply = (status) => new Response(null, { status });

async function readEvent(request, secret) {
  const timestamp = request.headers.get('x-now-timestamp');
  const signature = request.headers.get('x-now-signature');
  if (
    !/^\d{10}$/.test(timestamp) ||
    Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 ||
    !/^sha256=[a-f0-9]{64}$/.test(signature)
  )
    return reply(401);

  if (!request.body) return reply(400);
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.length;
    if (size > 16384) return reply(413);
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks);
  const digest = createHmac('sha256', secret)
    .update(timestamp + '.')
    .update(raw)
    .digest();
  if (!timingSafeEqual(digest, Buffer.from(signature.slice(7), 'hex'))) return reply(401);

  const event = JSON.parse(raw.toString('utf8'));
  if (typeof event?.eventId !== 'string' || !event.eventId) return reply(400);
  return event;
}

function message(topic) {
  return {
    topic,
    data: { type: 'nowpush.update' },
    android: { priority: 'NORMAL', collapse_key: 'nowpush.update', ttl: '3600s' },
    apns: {
      headers: {
        'apns-push-type': 'background',
        'apns-priority': '5',
        'apns-collapse-id': 'nowpush.update',
        'apns-expiration': String(Math.floor(Date.now() / 1000) + 3600),
      },
      payload: { aps: { 'content-available': 1 } },
    },
  };
}

// Keep one handler per destination in the host. A webhook can never choose a target or payload.
export function createFcmRelay({
  app,
  deployment,
  secret,
  projectId,
  topic,
  getAccessToken,
  fetch = globalThis.fetch,
}) {
  if (
    ![app, deployment, secret, projectId, topic].every(
      (v) => typeof v === 'string' && v.trim(),
    ) ||
    !/^[!-~]{32,}$/.test(secret) ||
    !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) ||
    !/^[a-zA-Z0-9_.~%-]{1,900}$/.test(topic) ||
    typeof getAccessToken !== 'function'
  )
    throw Error('Invalid FCM relay configuration');

  const endpoint = `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`;
  const seen = new Map();

  async function send() {
    const signal = AbortSignal.timeout(4000);
    // Some credential providers do not accept cancellation. Never pin a retry to a hung promise.
    const expired = new Promise((resolve) => {
      signal.addEventListener('abort', () => resolve(null), { once: true });
    });
    const token = await Promise.race([getAccessToken(signal), expired]);
    if (typeof token !== 'string' || !token.trim()) return false;
    signal.throwIfAborted();
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ message: message(topic) }),
      redirect: 'error',
      signal,
    });
    await response.body?.cancel();
    return response.ok;
  }

  return async function relay(request) {
    if (request.method !== 'POST') return reply(405);
    const event = await readEvent(request, secret).catch(() => reply(400));
    if (event instanceof Response) return event;
    if (event.app !== app || event.deployment !== deployment) return reply(403);
    if (!releaseEvents.has(event.type)) return reply(204);

    // Cover concurrent deliveries and the webhook worker's retry window in one process.
    const now = Date.now();
    for (const [id, entry] of seen) {
      if (entry.expires <= now) seen.delete(id);
    }
    let entry = seen.get(event.eventId);
    if (!entry) {
      if (seen.size >= 2048) return reply(503);
      entry = { expires: now + 900000, sent: send().catch(() => false) };
      seen.set(event.eventId, entry);
    }
    if (await entry.sent) return reply(204);
    if (seen.get(event.eventId) === entry) seen.delete(event.eventId);
    return reply(503);
  };
}
