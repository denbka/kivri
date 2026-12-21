import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';

// Only the isolated sandbox sees these settings. Never use a real integration for tests.
export async function observeReviews(t, manage, target) {
  const messages = [];
  const sink = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    messages.push({ body, headers: req.headers });
    res.end();
  }).listen(0, '127.0.0.1');
  await once(sink, 'listening');
  t.after(() => sink.close());

  const secret = randomBytes(32).toString('hex');
  process.env.WEBHOOK_URL = 'http://127.0.0.1:' + sink.address().port + '/events';
  process.env.WEBHOOK_SECRET = secret;
  await manage('integrations', ...target, '--set', '{"webhook":true,"sentry":false}');
  return () =>
    messages.map(({ body, headers }) => {
      const signature = createHmac('sha256', secret)
        .update(headers['x-now-timestamp'] + '.' + body)
        .digest('hex');
      assert.equal(headers['x-now-signature'], 'sha256=' + signature);
      return JSON.parse(body);
    });
}
