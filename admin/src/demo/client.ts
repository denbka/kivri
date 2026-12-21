import type { AppSummary, LinkInput, Project } from '../api';
import {
  addApp,
  addEnvironment,
  app,
  apps,
  audit,
  check,
  copy,
  date,
  env,
  id,
  keys,
  log,
  notification,
  projects,
  record,
  requireItem,
  type Application,
  type Client,
} from './state';
import { modules } from './modules';
import { releases } from './releases';
import { reports } from './reports';
import { settings } from './settings';
export { ApiError } from '../ApiError';

function summary(a: Application): AppSummary {
  return copy({
    name: a.name,
    id: a.id,
    createdAt: a.createdAt,
    membership: a.membership,
    signingEnabled: a.signing.enabled,
    deployments: a.environments.map(({ dep }) => ({ name: dep.name, key: dep.key })),
  });
}

const conflict = 'Project, platform or app already exists. Refresh and check the names.';
function project(item: Project) {
  const p = requireItem(projects.find((x) => x.id === item.id));
  check(p.revision === item.revision, 'Project changed. Refresh and retry.');
  return p;
}

function attach(p: Project, links: LinkInput[]) {
  const platforms = new Set(
    apps.filter((a) => a.membership?.projectId === p.id).map((a) => a.membership?.platform),
  );
  const names = new Set(apps.map((a) => a.name));
  const used = new Set(apps.filter((a) => a.membership).map((a) => a.id));
  for (const row of links) {
    check(!platforms.has(row.platform), conflict);
    platforms.add(row.platform);
    if ('name' in row) {
      check(!names.has(row.name), conflict);
      names.add(row.name);
    } else {
      check(!used.has(row.appId) && apps.some((a) => a.id === row.appId), conflict);
      used.add(row.appId);
    }
  }
  for (const row of links) {
    const a =
      'name' in row ? addApp(row.name) : requireItem(apps.find((a) => a.id === row.appId));
    a.membership = { project: p, projectId: p.id, platform: row.platform };
  }
  p.revision++;
  log('projects/' + p.id);
  return copy(p);
}

export const api: Client = {
  ...reports,
  ...modules,
  ...settings,
  ...releases,
  apps: async () => apps.map(summary),
  createApp: async (name) => {
    const a = addApp(name);
    log('apps', 'POST', name);
    return summary(a);
  },
  deleteApp: async (name) => {
    const a = app(name);
    check(!a.membership);
    apps.splice(apps.indexOf(a), 1);
    log('apps/' + name, 'DELETE');
  },
  createProject: async (name, links) => {
    check(!projects.some((p) => p.name === name), conflict);
    const p = { id: id(), name, revision: 0 };
    attach(p, links);
    projects.push(p);
    return copy(p);
  },
  renameProject: async (item, name) => {
    const p = project(item);
    check(!projects.some((x) => x !== p && x.name === name), conflict);
    p.name = name;
    p.revision++;
    log('projects/' + p.id, 'PATCH');
    return copy(p);
  },
  addPlatform: async (p, row) => attach(project(p), [row]),
  detachPlatform: async (item, appId) => {
    const p = project(item);
    requireItem(apps.find((a) => a.id === appId && a.membership?.projectId === p.id)).membership =
      null;
    p.revision++;
    log('projects/' + p.id + '/platforms/' + appId, 'DELETE');
    return copy(p);
  },
  removeProject: async (item) => {
    const p = project(item);
    check(!apps.some((a) => a.membership?.projectId === p.id));
    projects.splice(projects.indexOf(p), 1);
    log('projects/' + p.id, 'DELETE');
  },
  deployments: async (a) => copy(app(a).environments.map((e) => e.dep)),
  createDeployment: async (a, name) => {
    const dep = addEnvironment(app(a), name);
    log('apps/' + a + '/deployments', 'POST', name);
    return copy(dep);
  },
  deleteDeployment: async (a, d) => {
    const row = env(a, d);
    app(a).environments = app(a).environments.filter((e) => e !== row);
    log('apps/' + a + '/deployments/' + d, 'DELETE');
  },
  rotateKey: async (a, d) => {
    const e = env(a, d);
    e.dep.key = id();
    log('apps/' + a + '/deployments/' + d + '/rotate-key');
    return copy(e.dep);
  },
  signing: async (a) => copy(app(a).signing),
  setSigningKey: async (a, publicKey, keep) => {
    const s = app(a).signing;
    s.previousKeyId = keep ? s.keyId : null;
    s.keyId = id();
    s.enabled = true;
    s.publicKey = publicKey;
    log('apps/' + a + '/signing', 'PUT');
    return copy(s);
  },
  retireKey: async (a) => {
    app(a).signing.previousKeyId = null;
    log('apps/' + a + '/signing/previous', 'DELETE');
    return copy(app(a).signing);
  },
  removeSigningKey: async (a) => {
    app(a).signing = {
      app: a,
      enabled: false,
      keyId: null,
      previousKeyId: null,
      publicKey: null,
    };
    log('apps/' + a + '/signing', 'DELETE');
    return copy(app(a).signing);
  },
  keys: async () => copy(keys),
  createKey: async (name, role, expiresAt, scope) => {
    check(!keys.some((k) => k.name === name && !k.revokedAt), 'Key name already used');
    const k = {
      name,
      role,
      expiresAt: expiresAt ?? null,
      scope,
      id: id(),
      revokedAt: null,
      createdAt: date(),
    };
    keys.unshift(k);
    log('keys', 'POST', name);
    return { ...k, token: 'DEMO-ONLY-' + k.id };
  },
  rotateAccessKey: async (key) => {
    const k = requireItem(keys.find((k) => k.id === key));
    k.revokedAt = date();
    return api.createKey(k.name, k.role, k.expiresAt ?? undefined, k.scope);
  },
  revokeKey: async (key) => {
    requireItem(keys.find((k) => k.id === key)).revokedAt = date();
    log('keys/' + key, 'DELETE');
  },
  audit: async (before, limit = 100) => {
    const start = before ? audit.findIndex((row) => row.id === before) + 1 : 0;
    return copy(audit.slice(start, start + limit));
  },
  protection: async (a, d, enabled) => {
    env(a, d).dep.protected = enabled;
    record(env(a, d), 'policy', d);
    return { protected: enabled };
  },
  policy: async (a, d) => copy(env(a, d).policy),
  savePolicy: async (a, d, p) => {
    env(a, d).policy = copy(p);
    record(env(a, d), 'policy', d);
    return copy(p);
  },
  integrations: async (a, d) => copy(env(a, d).integrations),
  saveIntegrations: async (a, d, options) => {
    const e = env(a, d);
    const routes = e.integrations.routes?.map((r) => {
      const events = options.filters?.[r.name] ?? [];
      return { ...r, enabled: !!events.length, events };
    });
    e.integrations = { ...options, routes };
    log('apps/' + a + '/deployments/' + d + '/integrations', 'PUT');
    return copy(e.integrations);
  },
  deliveries: async (a, d) => copy(env(a, d).deliveries),
  testNotification: async (a, d, channel) => {
    env(a, d).deliveries.unshift(notification('test', channel));
    log('apps/' + a + '/deployments/' + d + '/integrations/test');
  },
  retryDelivery: async (a, d, key) => {
    const row = requireItem(env(a, d).deliveries.find((n) => n.id === key));
    row.status = 'sent';
    row.attempts++;
    row.lastError = null;
    log('apps/' + a + '/deployments/' + d + '/deliveries/' + key + '/retry');
  },
};
