import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { checkRunning } from '../scripts/running-host.mjs';
import { ProfileError } from '../scripts/profile-input.mjs';

const marker = randomBytes(32).toString('hex');
const name = 'kivri-' + marker.slice(0, 16);

function fixture() {
  const role = 'codepush';
  const network = name + '_default';
  const ports = { '3000/tcp': [{ HostIp: '127.0.0.1', HostPort: '4567' }] };
  const id = 'a'.repeat(64);
  const service = {
    image: 'kivri:local',
    read_only: true,
    user: '900:900',
    environment: { KEY: marker + '==', STRICT_DELIVERY: 'true' },
    ports: [{ target: 3000, host_ip: '127.0.0.1', published: '4567', protocol: 'tcp' }],
    volumes: [
      { type: 'bind', source: '/data dir', target: '/data' },
      { type: 'volume', source: 'store', target: '/records', read_only: true },
    ],
    secrets: [{ source: 'metrics_token', target: '/run/secrets/metrics_token' }],
    restart: 'unless-stopped',
    tmpfs: ['/tmp:noexec,nosuid,nodev,size=64m,mode=1777'],
    ulimits: { core: {} },
    healthcheck: {
      test: ['CMD', 'check'],
      interval: '1m0s',
      timeout: '10s',
      retries: 2,
      start_period: '5m0s',
      start_interval: '3s',
    },
  };
  const image = {
    Id: 'sha256:' + 'b'.repeat(64),
    Config: {
      User: '1000:1000',
      WorkingDir: '/api',
      Cmd: ['start'],
      Entrypoint: ['node'],
      Env: ['PATH=/bin', 'STRICT_DELIVERY=false'],
    },
  };
  const container = {
    Id: id,
    Image: image.Id,
    State: { Status: 'running', Running: true, Health: { Status: 'healthy' } },
    Config: {
      Image: service.image,
      User: service.user,
      WorkingDir: '/api',
      Healthcheck: {
        Test: ['CMD', 'check'],
        Interval: 60e9,
        Timeout: 10e9,
        Retries: 2,
        StartPeriod: 300e9,
        StartInterval: 3e9,
      },
      Cmd: ['start'],
      Entrypoint: ['node'],
      Env: ['STRICT_DELIVERY=true', 'KEY=' + marker + '==', 'PATH=/bin'],
      Labels: {
        'com.docker.compose.service': role,
        'com.docker.compose.project': name,
        'com.docker.compose.oneoff': 'False',
      },
    },
    HostConfig: {
      ReadonlyRootfs: true,
      CapDrop: ['ALL'],
      SecurityOpt: ['no-new-privileges:true'],
      NetworkMode: network,
      RestartPolicy: { Name: 'unless-stopped' },
      Ulimits: [{ Name: 'core', Soft: 0, Hard: 0 }],
      Tmpfs: { '/tmp': 'size=64m,nodev,noexec,nosuid,mode=1777' },
      PortBindings: structuredClone(ports),
    },
    NetworkSettings: { Networks: { [network]: {} }, Ports: { ...ports, '9000/tcp': null } },
    Mounts: [
      { Type: 'bind', Source: '/data dir', Destination: '/data', RW: true },
      { Type: 'volume', Name: name + '_store', Destination: '/records', RW: false },
      { Type: 'tmpfs', Destination: '/tmp', RW: true },
      { Type: 'bind', Destination: '/run/secrets/metrics_token', RW: false },
    ],
  };
  const model = {
    name,
    networks: { default: { name: network } },
    volumes: { store: { name: name + '_store' } },
    services: { [role]: service },
  };
  const calls = [];
  const docker = (...args) => {
    calls.push(args);
    assert(!args.some((arg) => arg.includes(marker)));
    if (args[1] === 'ls') {
      assert.deepEqual(args, [
        'container',
        'ls',
        '--all',
        '--quiet',
        '--no-trunc',
        '--filter',
        'label=com.docker.compose.project=' + name,
      ]);
      return id + '\n';
    }
    if (args[0] === 'image') {
      assert.deepEqual(args, ['image', 'inspect', service.image]);
      return JSON.stringify([image]);
    }
    assert.deepEqual(args, ['container', 'inspect', id]);
    return JSON.stringify([container]);
  };
  return { model, docker, container, calls };
}

function denied(model, docker) {
  assert.throws(
    () => checkRunning(model, docker),
    (error) => error instanceof ProfileError && !error.message.includes(marker),
  );
}

// E2E PROD-22
test('running checks inspect only the exact prepared Docker project and fail closed on replacement', () => {
  const { model, docker, calls } = fixture();
  assert.deepEqual(checkRunning(model, docker), { running: 1, healthy: 1 });
  assert.equal(calls.length, 4);
  let reads = 0;
  denied(model, (...args) =>
    args[1] === 'ls' && ++reads === 2 ? 'd'.repeat(64) : docker(...args),
  );
  for (const result of ['', marker + '\n' + 'a'.repeat(64), '--argument', '{']) {
    denied(model, () => result);
    denied(model, (...args) => (args[1] === 'inspect' ? result : docker(...args)));
  }
  denied(model, () => {
    throw Error(marker);
  });
  const result = spawnSync(
    process.execPath,
    ['scripts/production-check.mjs', '--running', '--json'],
    { env: {}, encoding: 'utf8' },
  );
  assert.equal(result.status, 1);
  assert.match(JSON.parse(result.stdout).errors[0], /only with.*--host/);
});

// E2E PROD-23 PROD-24
test('running checks reject unexpected image, environment, state, privileges, mounts and public ports', () => {
  for (const change of [
    (c) => {
      c.Config.Labels['com.docker.compose.oneoff'] = 'True';
    },
    (c) => {
      c.Config.Labels['com.docker.compose.project'] = 'unrelated';
    },
    (c) => {
      c.Config.Labels['com.docker.compose.service'] = 'backup';
    },
    (c) => {
      c.Image = marker;
    },
    (c) => {
      c.Config.User = '0:0';
    },
    (c) => {
      c.Config.Image = 'kivri:old';
    },
    (c) => {
      c.Config.Entrypoint = ['sh'];
    },
    (c) => {
      c.Config.Cmd = [];
    },
    (c) => {
      c.Config.WorkingDir = '/tmp';
    },
    (c) => {
      c.Config.Healthcheck.Test = ['CMD', 'true'];
    },
    (c) => {
      c.Config.Healthcheck.Interval = 50e9;
    },
    (c) => {
      c.Config.Healthcheck.StartPeriod = 0;
    },
    (c) => {
      c.Config.Healthcheck.StartInterval = 30e9;
    },
    (c) => {
      c.Config.Healthcheck.Retries++;
    },
    (c) => {
      c.HostConfig.Tmpfs['/tmp'] = 'size=64m,nodev,nosuid,mode=1777';
    },
    (c) => {
      c.HostConfig.Ulimits[0].Hard = 100;
    },
    (c) => {
      c.HostConfig.SecurityOpt.push('seccomp=unconfined');
    },
    (c) => {
      c.HostConfig.RestartPolicy.Name = 'no';
    },
    (c) => {
      c.Mounts[3].RW = true;
    },
    (c) => {
      c.Mounts.push({ Type: 'tmpfs', Destination: '/data', RW: true });
    },
    (c) => {
      c.Config.Env[0] = 'STRICT_DELIVERY=false';
    },
    (c) => {
      c.Config.Env.push('KEY=' + marker);
    },
    (c) => {
      c.Config.Env.push('EXTRA=value');
    },
    (c) => {
      c.State.Health.Status = 'starting';
    },
    (c) => {
      c.State.Paused = true;
    },
    (c) => {
      c.HostConfig.Privileged = true;
    },
    (c) => {
      c.HostConfig.CapAdd = ['SYS_ADMIN'];
    },
    (c) => {
      c.HostConfig.ReadonlyRootfs = false;
    },
    (c) => {
      c.HostConfig.SecurityOpt = [];
    },
    (c) => {
      c.HostConfig.NetworkMode = 'host';
    },
    (c) => {
      c.NetworkSettings.Networks.shared = {};
    },
    (c) => {
      c.NetworkSettings.Ports['3000/tcp'][0].HostIp = '0.0.0.0';
    },
    (c) => {
      c.HostConfig.PortBindings['3000/tcp'][0].HostPort = '1';
    },
    (c) => {
      c.Mounts[0].Source = '/other';
    },
    (c) => {
      c.Mounts[1].Name = 'old_store';
    },
    (c) => {
      c.Mounts[1].RW = true;
    },
    (c) => {
      c.Mounts.push({ Type: 'bind', Source: '/other', Destination: '/extra', RW: true });
    },
  ]) {
    const { model, docker, container } = fixture();
    change(container);
    denied(model, docker);
  }
});

// E2E PROD-28
test('Mac Desktop bind paths must match the planned path, target and access mode exactly', () => {
  const { model, docker, container } = fixture();
  const mount = container.Mounts[0];
  const entry = '/host_mnt/data dir:/data:rw';
  const inspect = (...args) => {
    if (args[0] !== 'info') return docker(...args);
    assert.deepEqual(args, ['info', '--format', '{{.OperatingSystem}}']);
    return 'Docker Desktop\n';
  };
  mount.Source = '/host_mnt/data dir';
  container.HostConfig.Binds = [entry];
  const check = (client = inspect, platform = 'darwin') => checkRunning(model, client, platform);
  const mismatch = (client, platform) =>
    assert.throws(() => check(client, platform), ProfileError);
  assert.deepEqual(check(), { running: 1, healthy: 1 });
  mismatch(inspect, 'linux');
  mismatch((...args) => (args[0] === 'info' ? 'Debian GNU/Linux' : docker(...args)));
  for (const other of [
    undefined,
    [],
    [entry + 'o'],
    [entry.replace(':rw', ':ro')],
    [entry.replace(':/data:', ':/other:')],
    [entry.replace('/host_mnt', '')],
  ]) {
    container.HostConfig.Binds = other;
    mismatch();
  }
  for (const other of [
    '/other/data dir',
    '/host_mnt/other/data dir',
    '/host_mnt/data dir-2',
    '/host_mnt/../data dir',
    '/host_mnt/host_mnt/data dir',
  ]) {
    mount.Source = other;
    container.HostConfig.Binds = [other + ':/data:rw'];
    mismatch();
  }
  mount.Source = '/host_mnt/data dir';
  mount.RW = false;
  container.HostConfig.Binds = ['/host_mnt/data dir:/data:ro'];
  mismatch();
  model.services.codepush.volumes[0].read_only = true;
  assert.deepEqual(check(), { running: 1, healthy: 1 });
});
