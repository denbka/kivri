import { homedir } from 'node:os';
import { AsyncLocalStorage } from 'node:async_hooks';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, rmSync, existsSync } from 'node:fs';
import { check, CheckError } from './checks.mjs';

const CONFIG_PATH = join(homedir(), '.kivri.json');
const scoped = new AsyncLocalStorage();

// Keep a local Staging credential within this call. Never log in globally or
// put it in the environment inherited by an application's build process.
export function withLocalAuth(server, key, verify, task) {
  return scoped.run({ ...credentials(server, key), verify }, task);
}

export function loadConfig() {
  if (!existsSync(CONFIG_PATH)) return {};
  try {
    return JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function endpoint(server) {
  const hint = 'Use HTTPS or a loopback URL without credentials, query or fragment';
  if (
    typeof server !== 'string' ||
    !/^https?:\/\/[^/@]+(?:\/|$)/i.test(server) ||
    /[?#\\\s]/.test(server) ||
    !URL.canParse(server)
  )
    throw new CheckError(hint);

  const url = new URL(server);
  const local =
    url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.username || url.password || !(url.protocol === 'https:' || local))
    throw new CheckError(hint);

  return url.href.replace(/\/+$/, '');
}

function credentials(server, key) {
  if (typeof key !== 'string' || !/^[!-~]+$/.test(key))
    throw new CheckError('Provide a non-empty access key without spaces');
  return { server: endpoint(server), key };
}

export function saveConfig({ server, key }) {
  const next = credentials(server, key);
  writePrivateJson(CONFIG_PATH, next);
  return CONFIG_PATH;
}

export function writePrivateJson(path, data) {
  const temporary = path + '.' + randomUUID();
  try {
    writeFileSync(temporary, JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export function configPath() {
  return CONFIG_PATH;
}

export function resolveAuth({ optional = false } = {}) {
  if (scoped.getStore()) return scoped.getStore();
  // A CI override must never pair one server's token with another server's URL.
  const { CODEPUSH_SERVER_URL: server, CODEPUSH_ACCESS_KEY: key } = process.env;
  if (server !== undefined || key !== undefined) {
    if (!server || !key)
      throw new CheckError('Set CODEPUSH_SERVER_URL and CODEPUSH_ACCESS_KEY together');
    return credentials(server, key);
  }

  const cfg = loadConfig();
  if (optional && !cfg.server && !cfg.key) return;
  if (!cfg.server || !cfg.key)
    throw new CheckError(
      'Not configured. Run kivri login or set CODEPUSH_SERVER_URL and CODEPUSH_ACCESS_KEY',
    );
  return credentials(cfg.server, cfg.key);
}

export let lastResult;

// A checkout may execute build tools between selecting a target and uploading.
// Keep the original management endpoint fixed without passing credentials to Metro.
export function releaseServer(flags) {
  if (flags.preview || (!flags['dry-run'] && !flags.out)) return resolveAuth().server;
}

export function checkServer(expected, actual) {
  check(
    !expected || expected === actual,
    'The management server changed. Check login before retrying.',
  );
}

export async function api(path, { method = 'GET', json, form, expectedServer } = {}) {
  const { server, key, verify } = resolveAuth();
  checkServer(expectedServer, server);
  if (verify) await verify();
  const headers = { authorization: `Bearer ${key}` };
  let body;
  if (json !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(json);
  } else if (form !== undefined) {
    body = form; // fetch sets the multipart content-type + boundary
  }

  const target = new URL(path, server + '/');
  if (!target.href.startsWith(server + '/')) throw new Error('Invalid API path');

  let res;
  try {
    res = await fetch(target, {
      method,
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(120000),
    });
  } catch (e) {
    throw new Error(`cannot reach ${server}: ${e.message}`);
  }

  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const m = data?.message ?? data?.error ?? data?.raw ?? res.statusText;
    const message = String(Array.isArray(m) ? m.join(', ') : m).replaceAll(key, '[redacted]');
    throw new Error(`${method} ${path} → ${res.status}: ${message.slice(0, 1000)}`);
  }
  lastResult = data;
  return data;
}

export async function publicFetch(path, server = resolveAuth().server) {
  const res = await fetch(new URL(path, endpoint(server) + '/'), {
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  const text = await res.text();
  try {
    return { status: res.status, body: JSON.parse(text) };
  } catch {
    return { status: res.status, body: text };
  }
}
