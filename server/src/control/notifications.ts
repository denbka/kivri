import { controlEvents } from './events';
import { createHash, createHmac } from 'node:crypto';
import { Delivery, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ensure, object } from '../device/rules';
import { alertDestinations } from '../infra/alerts';
import { serializable } from '../prisma/transaction';

export const available = () => ({
  webhook: !!process.env.WEBHOOK_URL && (process.env.WEBHOOK_SECRET?.length ?? 0) >= 32,
  sentry: !!process.env.SENTRY_DSN,
});

const legacy = ['webhook', 'sentry'] as const;
const types = [...controlEvents, 'crash', 'rejected', 'deliveryFailed', 'runtimeFailure'];
// Existing subscriptions must not start exporting new device events.
const sentryDefaults = ['autoStop', 'crash', 'rejected'];
const sentryEvents = [...sentryDefaults, 'deliveryFailed', 'runtimeFailure'];
type Deployment = {
  id: string;
  name: string;
  app: { name: string };
  integrations: string | null;
};
type Route = {
  name: string;
  type: string;
  url: string;
  secret?: string;
  chatId?: string;
  app?: string;
  deployment?: string;
};
type Subscriptions = {
  since: Record<string, string>;
  filters: Record<string, string[]>;
  starts: Record<string, Record<string, string>>;
};

function destinations(): Route[] {
  const routes: Route[] = alertDestinations(process.env, process.env.NODE_ENV === 'production');
  if (available().webhook)
    routes.push({
      name: 'webhook',
      type: 'webhook',
      url: process.env.WEBHOOK_URL!,
      secret: process.env.WEBHOOK_SECRET,
    });
  if (available().sentry)
    routes.push({ name: 'sentry', type: 'sentry', url: process.env.SENTRY_DSN! });
  return routes;
}
function allowed(route: Route, d: Deployment) {
  return !route.app || (route.app === d.app.name && route.deployment === d.name);
}
function options(name: string) {
  return name === 'sentry' ? sentryEvents : types;
}
function defaults(name: string) {
  return name === 'sentry' ? sentryDefaults : controlEvents;
}
function subscriptions(d: Deployment): Subscriptions {
  const { filters = {}, starts = {}, ...since } = JSON.parse(d.integrations ?? '{}');
  return { since, filters, starts };
}

export function checkDestinations() {
  if (process.env.WEBHOOK_URL && !available().webhook)
    throw Error('Set WEBHOOK_SECRET (32+ characters)');
  for (const route of destinations()) {
    let url: URL;
    try {
      url = new URL(route.url);
    } catch {
      throw Error('Invalid integration URL');
    }
    if (
      url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    )
      throw Error('Configured integrations require HTTPS');
    if (url.password || url.hash || (route.type !== 'sentry' && url.username))
      throw Error('Invalid integration URL');
    if (route.type === 'sentry' && (!url.username || !/\/\d+$/.test(url.pathname)))
      throw Error('Invalid Sentry DSN');
  }
}

export function preferences(d: Deployment) {
  const { since, filters } = subscriptions(d);
  const routes = destinations().filter((r) => allowed(r, d));
  const names = new Set([
    ...legacy,
    ...routes.map((r) => r.name),
    ...Object.keys(since).filter((k) => since[k]),
  ]);
  return {
    webhook: !!since.webhook,
    sentry: !!since.sentry,
    routes: [...names].map((name) => {
      const route = routes.find((r) => r.name === name);
      return {
        name,
        type: route?.type ?? 'offline',
        available: !!route,
        enabled: !!since[name],
        events: filters[name] ?? defaults(name),
        choices: options(name),
      };
    }),
  };
}

export async function configure(db: PrismaService, id: string, body: any) {
  ensure(
    object(body) && typeof body.webhook === 'boolean' && typeof body.sentry === 'boolean',
    'Expected webhook and sentry booleans',
  );
  ensure(body.filters === undefined || object(body.filters), 'Invalid notification filters');
  return serializable(db, async (tx) => {
    const d = await tx.deployment.findUniqueOrThrow({ where: { id }, include: { app: true } });
    const { since, filters, starts } = subscriptions(d);
    const routes = destinations().filter((r) => allowed(r, d));
    const requested = body.filters ?? {};
    for (const channel of new Set([...legacy, ...Object.keys(requested)])) {
      const custom = Object.prototype.hasOwnProperty.call(requested, channel);
      const events = custom ? requested[channel] : (filters[channel] ?? defaults(channel));
      ensure(
        Array.isArray(events) &&
          events.length <= types.length &&
          new Set(events).size === events.length &&
          events.every((e) => options(channel).includes(e)),
        'Invalid notification events',
      );
      const enabled =
        channel === 'webhook' || channel === 'sentry' ? body[channel] : events.length > 0;
      const active = routes.some((r) => r.name === channel);
      ensure(
        active ||
          (Object.prototype.hasOwnProperty.call(since, channel) &&
            (!enabled || (!custom && since[channel]))) ||
          (!enabled && legacy.some((n) => n === channel)),
        'Destination unavailable',
      );
      ensure(!enabled || events.length > 0, 'Choose at least one event');
      if (!enabled) {
        delete since[channel];
        delete filters[channel];
        delete starts[channel];
      } else {
        const now = new Date().toISOString();
        since[channel] ||= now;
        if (custom) {
          // A newly selected event starts now. Keep the backlog for unchanged subscriptions.
          const previous = filters[channel] ?? defaults(channel);
          starts[channel] = Object.fromEntries(
            events.map((type: string) => [
              type,
              previous.includes(type) ? (starts[channel]?.[type] ?? since[channel]) : now,
            ]),
          );
          filters[channel] = events;
        }
      }
      await tx.delivery.updateMany({
        where: {
          deploymentId: id,
          channel,
          status: { in: ['queued', 'retry'] },
          ...(enabled ? { type: { notIn: [...events, 'test'] } } : {}),
        },
        data: { status: 'cancelled' },
      });
    }
    const integrations = JSON.stringify({ ...since, filters, starts });
    await tx.deployment.update({ where: { id }, data: { integrations } });
    return preferences({ ...d, integrations });
  });
}

function subscribed(d: Deployment, channel: string, type: string, createdAt: Date) {
  const { since, filters, starts } = subscriptions(d);
  return (
    !!since[channel] &&
    new Date(starts[channel]?.[type] ?? since[channel]) <= createdAt &&
    (type === 'test' || (filters[channel] ?? defaults(channel)).includes(type))
  );
}

export function testNotification(db: PrismaService, id: string, channel: unknown) {
  return serializable(db, async (tx) => {
    const d = await tx.deployment.findUniqueOrThrow({ where: { id }, include: { app: true } });
    const route = destinations().find((r) => r.name === channel && allowed(r, d));
    ensure(route && subscriptions(d).since[route.name], 'Enable this destination first');
    const event = await tx.event.create({
      data: { deploymentId: id, type: 'test', subject: 'test' },
    });
    const payload = JSON.stringify({
      eventId: event.id,
      type: 'test',
      subject: 'test',
      createdAt: event.createdAt,
      app: d.app.name,
      deployment: d.name,
    });
    return tx.delivery.create({
      data: { deploymentId: id, eventId: event.id, type: 'test', channel: route.name, payload },
      select: { id: true, status: true },
    });
  });
}

export function retryDelivery(db: PrismaService, id: string, deliveryId: string) {
  return serializable(db, async (tx) => {
    const row = await tx.delivery.findFirst({
      where: { id: deliveryId, deploymentId: id, status: 'failed' },
      include: { deployment: { include: { app: true } }, event: true },
    });
    ensure(
      row &&
        destinations().some((r) => r.name === row.channel && allowed(r, row.deployment)) &&
        subscribed(row.deployment, row.channel, row.type, row.event.createdAt),
      'Select a failed delivery on an active subscription',
    );
    const result = await tx.delivery.updateMany({
      where: { id: row.id, status: 'failed' },
      data: { status: 'queued', retryAt: new Date(), lastError: null, attempts: 0 },
    });
    ensure(result.count === 1, 'Delivery changed');
    return { id: row.id, status: 'queued' };
  });
}

// Only a deployment's known signed labels qualify. Attach the revision seen
// while enqueuing, never a device ID, user description or the proof itself.
async function releaseTags(
  db: PrismaService,
  deploymentId: string,
  events: { type: string; subject: string }[],
) {
  const labels = [
    ...new Set(
      events
        .filter(
          ({ type, subject }) => sentryEvents.includes(type) && /^v[1-9]\d{0,12}$/.test(subject),
        )
        .map((r) => r.subject),
    ),
  ];
  const tags = new Map<string, Record<string, string>>();
  if (!labels.length) return tags;
  const releases = await db.release.findMany({
    where: { deploymentId, label: { in: labels }, signed: true },
    select: {
      label: true,
      packageHash: true,
      runtime: true,
      sequence: true,
      revision: true,
      proof: true,
    },
  });
  for (const row of releases) {
    if (!row.proof || !row.runtime || !row.sequence) continue;
    try {
      const { ota } = JSON.parse(
        Buffer.from(row.proof.split('.')[1], 'base64url').toString('utf8'),
      );
      if (!['ios', 'android'].includes(ota?.platform)) continue;
      tags.set(row.label, {
        'kivri.label': row.label,
        'kivri.package': row.packageHash,
        'kivri.runtime': row.runtime,
        'kivri.sequence': String(row.sequence),
        'kivri.platform': ota.platform,
        'kivri.revision': String(row.revision),
      });
    } catch {
      // Preserve the alert even if its additional diagnostic data is unavailable.
    }
  }
  return tags;
}

// Persisted events are the outbox. Each channel consumes new events only after opt-in.
async function enqueue(db: PrismaService, routes: Route[]) {
  const deployments = await db.deployment.findMany({
    where: { integrations: { not: null } },
    select: { id: true, name: true, integrations: true, app: { select: { name: true } } },
  });
  for (const d of deployments) {
    const { since: from, filters, starts } = subscriptions(d);
    for (const route of routes) {
      const channel = route.name;
      if (!from[channel] || !allowed(route, d)) continue;
      const windows = new Map<string, string[]>();
      for (const type of filters[channel] ?? defaults(channel)) {
        const start = starts[channel]?.[type] ?? from[channel];
        if (!windows.has(start)) windows.set(start, []);
        windows.get(start)!.push(type);
      }
      const events = await db.event.findMany({
        where: {
          deploymentId: d.id,
          OR: Array.from(windows, ([start, types]) => ({
            createdAt: { gte: new Date(start) },
            type: { in: types },
          })),
          deliveries: { none: { channel } },
        },
        orderBy: { createdAt: 'asc' },
        take: 100,
      });
      const tags = ['webhook', 'sentry'].includes(route.type)
        ? await releaseTags(db, d.id, events)
        : undefined;
      for (const event of events) {
        const { id: eventId, type, subject, createdAt, variant, changeId } = event;
        const payload = JSON.stringify({
          eventId,
          type,
          subject,
          createdAt,
          variant,
          ...(changeId && { changeId }),
          ...(sentryEvents.includes(type) && tags?.has(subject) && { tags: tags.get(subject) }),
          app: d.app.name,
          deployment: d.name,
        });
        try {
          await db.delivery.create({
            data: { deploymentId: d.id, eventId, type, channel, payload },
          });
        } catch (e) {
          if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
        }
      }
    }
  }
}

async function send(row: Delivery, route: Route) {
  const url = new URL(route.url);
  let body = row.payload;
  const headers: Record<string, string> = {};
  if (route.type === 'webhook') {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', route.secret!)
      .update(timestamp + '.' + body)
      .digest('hex');
    headers['content-type'] = 'application/json';
    headers['x-now-timestamp'] = timestamp;
    headers['x-now-signature'] = 'sha256=' + signature;
  } else if (route.type !== 'sentry') {
    // Limit chat payloads to control metadata. Never include a user-supplied description.
    const { app, deployment, type, subject, variant } = JSON.parse(body);
    const text = [
      app,
      deployment,
      type,
      subject,
      type === 'autoStop' || type === 'deliveryFailed' ? variant : null,
    ]
      .filter(Boolean)
      .join(' · ')
      .replace(/[<>&@\r\n]/g, ' ');
    body = JSON.stringify(route.type === 'telegram' ? { chat_id: route.chatId, text } : { text });
    headers['content-type'] = 'application/json';
  } else {
    const dsn = url.href;
    const project = url.pathname.split('/').pop()!;
    const event_id = createHash('sha256').update(row.eventId).digest('hex').slice(0, 32);
    url.username = '';
    url.pathname = url.pathname.slice(0, -project.length) + 'api/' + project + '/envelope/';
    url.search = '';
    const { app, deployment, subject, type, createdAt, variant, tags } = JSON.parse(body);
    const event = {
      event_id,
      platform: 'node',
      level: 'error',
      timestamp: createdAt,
      message: 'OTA ' + type,
      release: app + '@' + subject,
      environment: deployment,
      tags: { app, deployment, label: subject, type, ...tags },
      ...(type === 'autoStop' || type === 'deliveryFailed' ? { extra: { reason: variant } } : {}),
    };
    body =
      [{ event_id, dsn, sent_at: new Date().toISOString() }, { type: 'event' }, event]
        .map((x) => JSON.stringify(x))
        .join('\n') + '\n';
    headers['content-type'] = 'application/x-sentry-envelope';
  }
  const res = await fetch(url, {
    headers,
    method: 'POST',
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  await res.body?.cancel();
  return res.status;
}

export async function deliver(db: PrismaService) {
  const routes = destinations();
  if (!routes.length) return;
  await enqueue(db, routes);
  // Separate batches keep unavailable channels from occupying other queues.
  await Promise.all(routes.map((route) => deliverChannel(db, route)));
}

async function deliverChannel(db: PrismaService, route: Route) {
  const rows = await db.delivery.findMany({
    // Initial sends are immediately eligible, independent of DB / worker clock skew.
    where: {
      channel: route.name,
      OR: [
        { status: 'queued' },
        { status: { in: ['retry', 'sending'] }, retryAt: { lte: new Date() } },
      ],
    },
    take: 50,
    orderBy: { retryAt: 'asc' },
  });
  for (const row of rows) {
    const where = { id: row.id, status: row.status, attempts: row.attempts };
    const dep = await db.deployment.findUnique({
      where: { id: row.deploymentId },
      include: { app: true },
    });
    if (
      !dep ||
      !allowed(route, dep) ||
      !subscribed(dep, row.channel, row.type, new Date(JSON.parse(row.payload).createdAt))
    ) {
      await db.delivery.updateMany({ where, data: { status: 'cancelled' } });
      continue;
    }
    const attempts = row.attempts + 1;
    const claimed = await db.delivery.updateMany({
      where,
      data: { attempts, status: 'sending', retryAt: new Date(Date.now() + 30000) },
    });
    if (!claimed.count) continue;
    const code = await send(row, route).catch(() => 0);
    const ok = code >= 200 && code < 300;
    await db.delivery.updateMany({
      where: { id: row.id, status: 'sending', attempts },
      data: {
        status: ok ? 'sent' : attempts >= 5 ? 'failed' : 'retry',
        lastError: ok ? null : code ? 'HTTP ' + code : 'Transport error',
        retryAt: new Date(Date.now() + 30000 * 2 ** (attempts - 1)),
      },
    });
  }
}
