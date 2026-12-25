import assert from 'node:assert/strict';

// Cgroup v2 reports cumulative CPU for all processes of a single container.
// Memory peaks are cumulative watermarks since the service started.
export function capacityStats(compose) {
  function usage(role) {
    const paths = ['/sys/fs/cgroup/cpu.stat', '/sys/fs/cgroup/memory.peak'];
    const args =
      role === 'postgres'
        ? ['cat', ...paths]
        : [
            'node',
            '-e',
            "for(const path of process.argv.slice(1)) console.log(require('node:fs').readFileSync(path,'utf8').trim())",
            ...paths,
          ];
    const output = compose(['exec', '-T', role, ...args]);
    const cpu = Number(/^usage_usec (\d+)$/m.exec(output)?.[1]);
    const peak = Number(output.split('\n').at(-1));
    assert(cpu > 0 && peak > 0, 'Expected readable cgroup v2 CPU and memory.peak');
    return { cpu, peak };
  }
  const stat = JSON.parse(
    compose([
      'exec',
      '-T',
      'postgres',
      'psql',
      '-XAt',
      '-U',
      'postgres',
      '-d',
      'codepush',
      '-c',
      `SELECT json_build_object('size',pg_database_size(datname),'commits',xact_commit,
      'rollbacks',xact_rollback,'inserted',tup_inserted,'updated',tup_updated,
      'reads',blks_read,'hits',blks_hit,'deadlocks',deadlocks,
      'walBytes',wal_bytes,'scheduled',num_timed,'requested',num_requested,
      'checkpointSyncMs',sync_time)
    FROM pg_stat_database CROSS JOIN pg_stat_checkpointer CROSS JOIN pg_stat_wal
    WHERE datname=current_database()`,
    ]),
  );
  const db = usage('postgres');
  const api = usage('codepush');
  return { ...stat, dbCpu: db.cpu, dbPeak: db.peak, apiCpu: api.cpu, apiPeak: api.peak };
}

// Read only fixed counters from the same scrape as the storage events.
export function trafficStats(lines) {
  function sample(name, operation) {
    const prefix = 'codepush_device_' + name + '{operation="' + operation + '"} ';
    const value = Number(lines.find((line) => line.startsWith(prefix))?.slice(prefix.length));
    assert(
      Number.isSafeInteger(value) && value >= 0,
      'Missing response size metric ' + operation,
    );
    return value;
  }
  const traffic = {};
  for (const operation of ['resolve', 'chunk', 'events']) {
    traffic[operation] = {
      bytes: sample('response_bytes_sum', operation),
      count: sample('response_bytes_count', operation),
      unknown: sample('unmeasured_responses_total', operation),
    };
  }
  return traffic;
}

export function trafficMatches(before, after, samples) {
  const sources = { resolve: ['resolve'], chunk: ['patch', 'blocks'], events: ['receipt'] };
  for (const [operation, parts] of Object.entries(sources)) {
    const sum = (field) =>
      parts.reduce((total, part) => total + (samples[part]?.[field] ?? 0), 0);
    const delta = (field) => after[operation][field] - before[operation][field];
    if (
      delta('count') !== sum('n') ||
      delta('bytes') !== sum('received') ||
      delta('unknown') !== 0
    )
      return false;
  }
  return true;
}
