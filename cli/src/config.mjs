import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { privatePath } from './local-files.mjs';
import { homedir } from 'node:os';
import { AsyncLocalStorage } from 'node:async_hooks';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { check, CheckError } from './checks.mjs';

const CONFIG_PATH = join(homedir(), '.kivri.json');
const scoped = new AsyncLocalStorage();

// Keep a local Staging credential within this call. Never log in globally or
// put it in the environment inherited by an application's build process.
export function withLocalAuth(server, key, verify, task) {
  return scoped.run({ ...credentials(server, key), verify }, task);
}

export function loadConfig() {
  if (!privatePath(CONFIG_PATH, false)) return {};
  let data;
  try {
    data = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    throw new CheckError('Invalid ~/.kivri.json. Run kivri login again.');
  }
  if (data && Object.hasOwn(data, 'key'))
    throw new CheckError(
      'Legacy login contains a stored key. Rotate it and run kivri login again to replace the file.',
    );
  return { server: endpoint(data?.server) };
}

export function endpoint(server) {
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

export function saveConfig({ server }) {
  writePrivateJson(CONFIG_PATH, { server: endpoint(server) });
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
  if (optional && !cfg.server) return;
  if (!cfg.server)
    throw new CheckError(
      'Not configured. Run kivri login or set CODEPUSH_SERVER_URL and CODEPUSH_ACCESS_KEY',
    );
  return cfg;
}

export async function promptKey(server) {
  if (!process.stdin.isTTY || !process.stderr.isTTY)
    throw new CheckError(
      'Use a terminal or set CODEPUSH_SERVER_URL and CODEPUSH_ACCESS_KEY together.',
    );
  // Read through a terminal with echo disabled. Never keep terminal history.
  const sink = new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  });
  const terminal = createInterface({
    input: process.stdin,
    output: sink,
    terminal: true,
    historySize: 0,
  });
  const controller = new AbortController();
  const cancel = () => controller.abort();
  terminal.once('SIGINT', cancel);
  terminal.once('close', cancel);
  try {
    process.stderr.write('Access key for ' + server + ' (hidden): ');
    return await terminal.question('', { signal: controller.signal });
  } catch {
    throw new Error('Login cancelled.');
  } finally {
    terminal.close();
    process.stderr.write('\n');
  }
}

// Concurrent requests in one invocation share one prompt bound to its destination.
let prompted;
function interactiveKey(server) {
  if (!prompted)
    prompted = { server, key: promptKey(server).then((value) => credentials(server, value).key) };
  checkServer(prompted.server, server);
  return prompted.key;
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

export async function api(
  path,
  { method = 'GET', json, form, expectedServer, observeDate } = {},
) {
  const { server, key: suppliedKey, verify } = resolveAuth();
  checkServer(expectedServer, server);
  if (verify) await verify();
  const key = suppliedKey ?? (await interactiveKey(server));
  // Local Staging checks the instance before every request. Do not retain
  // a management connection across the synchronous build that follows /me.
  const headers = { authorization: `Bearer ${key}`, ...(verify ? { connection: 'close' } : {}) };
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
  const started = Date.now();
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
  if (res.ok && observeDate) observeDate(res.headers.get('date'), started, Date.now());

  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const m = data?.message ?? data?.error ?? data?.raw ?? res.statusText;
    const message = String(Array.isArray(m) ? m.join(', ') : m)
      .replaceAll(key, '[redacted]')
      .replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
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
