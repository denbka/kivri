// Inspect only the running installation described by a prepared host.
// No exec, probes, registry access or configuration changes. Inspection output
// can contain passwords, so only fixed diagnostics may leave this module.
import { isDeepStrictEqual } from 'node:util';
import { ProfileError } from './profile-input.mjs';

function requireMatch(value, message) {
  if (!value) throw new ProfileError(message);
}

function environment(entries = []) {
  const values = Object.create(null);
  for (const entry of entries) {
    const split = entry.indexOf('=');
    const key = entry.slice(0, split);
    requireMatch(split > 0 && !Object.hasOwn(values, key), 'Check duplicate container settings.');
    values[key] = entry.slice(split + 1);
  }
  return { ...values };
}

function checkPorts(service, actual) {
  const expected = {};
  for (const port of service.ports ?? []) {
    expected[port.target + '/' + port.protocol] = [
      { HostIp: port.host_ip, HostPort: String(port.published) },
    ];
  }
  const bound = Object.fromEntries(
    Object.entries(actual ?? {}).filter(([, values]) => values?.length),
  );
  requireMatch(
    isDeepStrictEqual(bound, expected),
    'Check actual published ports on the running containers. Only the planned loopback bindings are allowed.',
  );
}

function checkMounts(model, service, container, isDesktop) {
  const { Mounts: mounts, HostConfig: host } = container;
  // Compose may inject the monitoring token directly or mount it read-only.
  // Neither path is a license to ignore arbitrary mounts under /run/secrets.
  const entries = mounts.filter((m) => {
    if (m.Type === 'tmpfs' && service.tmpfs?.some((spec) => spec.split(':')[0] === m.Destination))
      return false;
    return !(
      m.Type === 'bind' &&
      m.RW === false &&
      service.secrets?.some((s) => {
        const path = s.target || s.source;
        return m.Destination === (path.startsWith('/') ? path : '/run/secrets/' + path);
      })
    );
  });
  const planned = service.volumes ?? [];
  const matches = planned.every((volume) => {
    const m = entries.find((entry) => entry.Destination === volume.target);
    if (!m || m.Type !== volume.type || m.RW !== !volume.read_only) return false;
    if (m.Type === 'volume') return m.Name === model.volumes?.[volume.source]?.name;
    if (m.Source === volume.source) return true;
    // On macOS, Desktop can return the path inside its Linux VM. Require
    // both Engine records for this exact translation, never a suffix match.
    if (volume.type !== 'bind' || !volume.source.startsWith('/')) return false;
    const source = '/host_mnt' + volume.source;
    const bind = source + ':' + volume.target + (volume.read_only ? ':ro' : ':rw');
    return (
      m.Source === source && Array.isArray(host.Binds) && host.Binds.includes(bind) && isDesktop()
    );
  });
  requireMatch(
    entries.length === planned.length && matches,
    'Check running bind paths, volume names and mount permissions.',
  );
}

function checkScratch(service, host) {
  const expected = {};
  for (const spec of service.tmpfs ?? []) {
    const [target, flags] = spec.split(':');
    expected[target] = flags.split(',').sort();
  }
  const actual = Object.fromEntries(
    Object.entries(host.Tmpfs ?? {}).map(([target, flags]) => [target, flags.split(',').sort()]),
  );
  requireMatch(
    isDeepStrictEqual(actual, expected) &&
      (!Object.hasOwn(service.ulimits ?? {}, 'core') ||
        host.Ulimits?.some(
          (limit) => limit.Name === 'core' && limit.Soft === 0 && limit.Hard === 0,
        )),
    'Check temporary filesystem sizes, mount restrictions and core file limits.',
  );
}

// Compose renders the shipped intervals as Go durations such as 1m0s.
// Engine inspection returns integer nanoseconds.
function scheduled(clock, nanos) {
  if (!clock) return true;
  const parts = /^(?:(\d+)m)?(\d+)s$/.exec(clock);
  return parts && (Number(parts[1] ?? 0) * 60 + Number(parts[2])) * 1e9 === nanos;
}

function checkHealth(expected, actual) {
  if (!expected) return;
  requireMatch(
    isDeepStrictEqual(expected.test, actual?.Test) &&
      expected.retries === actual?.Retries &&
      scheduled(expected.interval, actual?.Interval) &&
      scheduled(expected.timeout, actual?.Timeout) &&
      scheduled(expected.start_period, actual?.StartPeriod) &&
      scheduled(expected.start_interval, actual?.StartInterval),
    'Check the running health check command, intervals and retries.',
  );
}

function checkService(model, service, container, image, isDesktop) {
  const { State: state, Config: config, HostConfig: host, NetworkSettings: network } = container;
  requireMatch(
    state.Status === 'running' && state.Running && !state.Restarting && !state.Paused,
    'Start the expected containers and wait for them to stay running.',
  );
  if (service.healthcheck || state.Health)
    requireMatch(
      state.Health?.Status === 'healthy',
      'Wait for Docker health checks to pass, including the first backup.',
    );
  checkHealth(service.healthcheck, config.Healthcheck);
  checkScratch(service, host);

  requireMatch(
    image?.Id === container.Image &&
      config.Image === service.image &&
      config.User === (service.user || image.Config.User) &&
      config.WorkingDir === image.Config.WorkingDir &&
      (!service.restart || host.RestartPolicy?.Name === service.restart) &&
      isDeepStrictEqual(config.Cmd, image.Config.Cmd) &&
      isDeepStrictEqual(config.Entrypoint, image.Config.Entrypoint),
    'Check running image IDs, users and startup commands against the prepared kit.',
  );
  const expected = { ...environment(image.Config.Env), ...service.environment };
  requireMatch(
    isDeepStrictEqual(environment(config.Env), expected),
    'Running settings differ from the prepared profile. Check environment overrides and changes since startup.',
  );
  requireMatch(
    !host.Privileged &&
      !host.CapAdd?.length &&
      !host.Devices?.length &&
      !host.DeviceRequests?.length &&
      !host.DeviceCgroupRules?.length &&
      !host.SecurityOpt?.some((option) => /[:=]unconfined$/i.test(option)) &&
      host.PidMode !== 'host' &&
      host.IpcMode !== 'host' &&
      host.NetworkMode !== 'host' &&
      isDeepStrictEqual(Object.keys(network.Networks), [model.networks.default.name]) &&
      (!service.read_only ||
        (host.ReadonlyRootfs &&
          host.CapDrop?.includes('ALL') &&
          host.SecurityOpt?.some((v) => /^no-new-privileges[:=]true$/.test(v)))),
    'Check running network isolation, capabilities and filesystem restrictions.',
  );
  checkPorts(service, host.PortBindings);
  checkPorts(service, network.Ports);
  checkMounts(model, service, container, isDesktop);
}

// The caller has already checked the project name, resolved profile and
// (for offline kits) the digest and IDs of every locally loaded image.
export function checkRunning(model, docker, platform = process.platform) {
  const { name, services } = model;
  const roles = Object.keys(services);
  const mismatch =
    'Expected one running container per service. Check the prepared project and finish temporary jobs.';
  try {
    requireMatch(
      roles.every((role) =>
        /^[a-z0-9][a-zA-Z0-9._/@:-]{0,511}$/.test(services[role].image ?? ''),
      ),
      'Check the prepared image references before inspecting the local project.',
    );
    const listing = () =>
      docker(
        'container',
        'ls',
        '--all',
        '--quiet',
        '--no-trunc',
        '--filter',
        'label=com.docker.compose.project=' + name,
      )
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .sort();
    const ids = listing();
    requireMatch(
      ids.length === roles.length && ids.every((id) => /^[a-f0-9]{64}$/.test(id)),
      mismatch,
    );
    const containers = JSON.parse(docker('container', 'inspect', ...ids));
    const images = JSON.parse(
      docker('image', 'inspect', ...roles.map((role) => services[role].image)),
    );
    let desktop;
    const isDesktop = () => {
      if (platform !== 'darwin') return false;
      desktop ??= docker('info', '--format', '{{.OperatingSystem}}').trim() === 'Docker Desktop';
      return desktop;
    };
    const remaining = new Set(roles);
    const byId = new Map(containers.map((c) => [c.Id, c]));
    let healthy = 0;
    for (const id of ids) {
      const container = byId.get(id);
      const labels = container?.Config?.Labels ?? {};
      const role = labels['com.docker.compose.service'];
      requireMatch(
        labels['com.docker.compose.project'] === name &&
          labels['com.docker.compose.oneoff']?.toLowerCase() === 'false' &&
          remaining.delete(role),
        mismatch,
      );
      checkService(model, services[role], container, images[roles.indexOf(role)], isDesktop);
      if (container.State.Health) healthy++;
    }
    requireMatch(!remaining.size && isDeepStrictEqual(listing(), ids), mismatch);
    return { running: ids.length, healthy };
  } catch (error) {
    if (error instanceof ProfileError) throw error;
    throw new ProfileError(
      'Check Docker access, local image availability and running project details.',
    );
  }
}
