import { audit } from './audit.mjs';
import { api } from './config.mjs';
import { getComparison } from './comparison.mjs';
import { enc, parseJson, depPath, output } from './arguments.mjs';

export async function controls([app, dep, key], flags, cmd) {
  const path = depPath(app, dep);
  if (cmd === 'compare') return output(await getComparison(path, flags));
  if (cmd === 'analytics')
    return output(await api(path + '/analytics?days=' + enc(flags.days ?? 30)));
  if (cmd === 'policy')
    return output(
      await api(path + '/policy', flags.set ? { method: 'PUT', json: parseJson(flags.set) } : {}),
    );
  if (cmd === 'experiment') {
    if (!key || flags.set || flags.remove) throw new Error('Specify an experiment key to read');
    return output(await api(path + '/settings/' + enc(key) + '/experiment'));
  }
  if (!key) {
    if (flags.set || flags.remove || flags.revision) throw new Error('Specify the key');
    const rows = await api(path + '/settings');
    return output(
      rows.filter(
        (item) =>
          (!flags.stale || item.lifecycle?.stale) &&
          (!flags['due-soon'] || item.lifecycle?.dueSoon),
      ),
    );
  }
  if (!!flags.set === !!flags.remove)
    throw new Error('Use exactly one of --set <json|@file> or --remove');
  if (flags.revision !== undefined && !/^(?:0|[1-9]\d{0,9})$/.test(flags.revision))
    throw new Error('Expected a non-negative integer revision');
  const query = new URLSearchParams();
  if (flags['require-review']) query.set('requireReview', 'true');
  if (flags.remove && flags.revision !== undefined) query.set('revision', flags.revision);
  const endpoint = path + '/settings/' + enc(key) + (query.size ? '?' + query : '');
  if (flags.remove)
    return output(
      await api(endpoint, {
        method: 'DELETE',
      }),
    );
  const json = parseJson(flags.set);
  if (flags.revision !== undefined) {
    if (json.revision !== undefined && json.revision !== Number(flags.revision))
      throw new Error('Conflicting revisions');
    json.revision = Number(flags.revision);
  }
  return output(await api(endpoint, { method: 'PUT', json }));
}

async function projects([action = 'ls', id, value, app, ...extra], flags) {
  const base = 'management/projects';
  if (action === 'coverage') {
    if (!id || value || app || extra.length || Object.keys(flags).length)
      throw Error('Use kivri project coverage <project-name> [--json]');
    const report = await api(base + '/coverage?name=' + enc(id));
    if (!Array.isArray(report.rows)) throw Error('Use a matching Kivri server and CLI.');
    console.log(report.project + ' · ' + report.days + ' days · ' + report.asOf);
    if (!report.rows.length) console.log('No signed runtime targets.');
    for (const row of report.rows) {
      const r = row.release;
      const label = r ? r.label + ' r' + r.revision + ' · ' + r.rollout + '%' : '—';
      const counts =
        row.confirmed === null
          ? 'no matching reports'
          : row.confirmed +
            '/' +
            row.observed +
            ' confirmed · ' +
            row.unconfirmed +
            ' unconfirmed';
      console.log(
        [
          row.platform,
          row.app,
          row.deployment,
          row.runtime,
          row.appVersion,
          row.contract,
          label,
          row.state,
          counts,
        ]
          .filter(Boolean)
          .join(' · '),
      );
    }
    return report;
  }
  const allowed = action === 'ls' ? 'days' : action === 'add' ? 'set' : 'revision';
  if (extra.length || Object.keys(flags).some((key) => key !== allowed))
    throw Error('Check project arguments and options');
  if (action === 'ls' && !id) return output(await api(base + '?days=' + enc(flags.days ?? 7)));
  if (action === 'add' && id && !value)
    return output(
      await api(base, { method: 'POST', json: { name: id, platforms: parseJson(flags.set) } }),
    );
  if (!id || !/^[a-zA-Z0-9_-]+$/.test(id) || !/^[1-9]\d*$/.test(flags.revision))
    throw Error('Expected project ID and --revision N from project ls');
  const revision = Number(flags.revision);
  const path = base + '/' + enc(id);
  if (action === 'rename' && value && !app)
    return output(await api(path, { method: 'PATCH', json: { name: value, revision } }));
  if (action === 'rm' && !value)
    return output(await api(path + '?revision=' + revision, { method: 'DELETE' }));
  if (action === 'detach' && /^[a-zA-Z0-9_-]+$/.test(value ?? '') && !app)
    return output(
      await api(path + '/platforms/' + enc(value) + '?revision=' + revision, {
        method: 'DELETE',
      }),
    );
  if (['attach', 'create-app'].includes(action) && value && app) {
    return output(
      await api(path + '/platforms', {
        method: 'POST',
        json: {
          revision,
          platform: value,
          ...(action === 'attach' ? { appId: app } : { name: app }),
        },
      }),
    );
  }
  throw Error('Expected project ls, coverage, add, attach, create-app, detach, rename or rm');
}

export async function management(args, flags, cmd) {
  if (cmd === 'project') return projects(args, flags);
  const [first, second, label, decision] = args;
  if (cmd === 'audit') return audit(flags);
  if (cmd.startsWith('setting-')) {
    const base = depPath(first, second);
    if (cmd === 'setting-review')
      return output(
        await api(
          base + '/setting-review',
          flags.set === undefined
            ? {}
            : { method: 'PUT', json: { enabled: parseJson(flags.set) } },
        ),
      );
    if (cmd === 'setting-history') {
      if (flags.id !== undefined) {
        if (
          typeof flags.id !== 'string' ||
          !/^[a-zA-Z0-9_-]{1,128}$/.test(flags.id) ||
          label ||
          flags.status !== undefined ||
          flags.before !== undefined
        )
          throw new Error('Use --id CHANGE_ID without history filters');
        return output(await api(base + '/setting-changes/' + enc(flags.id)));
      }
      const query = new URLSearchParams();
      if (label) query.set('key', label);
      for (const field of ['status', 'before'])
        if (flags[field] !== undefined) query.set(field, flags[field]);
      return output(await api(base + '/setting-changes' + (query.size ? '?' + query : '')));
    }
    if (!label || !/^(?:0|[1-9]\d{0,9})$/.test(flags.revision))
      throw new Error('Specify a key or change ID and --revision N');
    const revision = Number(flags.revision);
    if (cmd === 'setting-decide') {
      if (!['approve', 'reject'].includes(decision))
        throw new Error('Expected approve or reject');
      return output(
        await api(base + '/setting-changes/' + enc(label) + '/review', {
          method: 'POST',
          json: { revision, decision },
        }),
      );
    }
    if (cmd === 'setting-restore' && !decision) throw new Error('Expected the change ID');
    const path =
      base +
      '/settings/' +
      enc(label) +
      (cmd === 'setting-restore'
        ? '/restore/' + enc(decision) + (flags['require-review'] ? '?requireReview=true' : '')
        : '/disable');
    return output(await api(path, { method: 'POST', json: { revision, side: flags.side } }));
  }
  if (cmd === 'keys') {
    const path = 'management/keys';
    if (!first || first === 'ls') return output(await api(path));
    if (!second) throw new Error('Specify a key name or ID');
    if (first === 'create')
      return output(
        await api(path, {
          method: 'POST',
          json: {
            name: second,
            role: flags.role,
            scope: parseJson(flags.scope),
            expiresAt: flags['expires-at'],
          },
        }),
      );
    if (first === 'rotate')
      return output(await api(path + '/' + enc(second) + '/rotate', { method: 'POST' }));
    if (first === 'revoke')
      return output(await api(path + '/' + enc(second), { method: 'DELETE' }));
    throw new Error('Expected keys ls, create, revoke or rotate');
  }
  const base = depPath(first, second);
  if (cmd === 'integrations' && label) {
    if (label !== 'test' || !decision || flags.set)
      throw Error('Expected integrations <app> <deployment> test <channel>');
    return output(
      await api(base + '/integrations/test', { method: 'POST', json: { channel: decision } }),
    );
  }
  if (cmd === 'deliveries' && label) {
    if (label !== 'retry' || !decision)
      throw Error('Expected deliveries <app> <deployment> retry <id>');
    return output(
      await api(base + '/deliveries/' + enc(decision) + '/retry', { method: 'POST', json: {} }),
    );
  }
  if (cmd === 'rollout' && decision === 'start') {
    if (args.length !== 4 || !label || !flags.set || !/^[1-9]\d*$/.test(flags.revision))
      throw Error('Expected rollout <app> <deployment> <label> start --set <plan> --revision N');
    const automation = parseJson(flags.set);
    if (automation?.enabled !== true) throw Error('An enabled rollout plan is required');
    const revision = Number(flags.revision);
    const [head] = await api(base + '/history');
    if (
      !head ||
      head.label !== label ||
      head.revision !== revision ||
      !head.isDisabled ||
      head.automation ||
      head.stoppedAt ||
      head.composition ||
      head.approval === 'rejected'
    )
      throw Error('Expected the latest paused upload at this revision. Refresh release history.');
    return output(
      await api(base + '/release/' + enc(label), {
        method: 'PATCH',
        json: { automation, revision, isDisabled: false },
      }),
    );
  }

  if (cmd === 'rollout' && decision) {
    if (decision !== 'confirm' || !label || !flags.revision || flags.set)
      throw Error('Expected rollout <app> <deployment> <label> confirm --revision N');
    return output(
      await api(base + '/release/' + enc(label) + '/confirm', {
        method: 'POST',
        json: { revision: Number(flags.revision) },
      }),
    );
  }
  if (cmd === 'review' || cmd === 'rollout') {
    if (!label) throw new Error('Specify the release label');
    const path = base + '/release/' + enc(label);
    if (cmd === 'review') {
      if (!['approve', 'reject'].includes(decision) || !flags.revision)
        throw new Error('Expected approve|reject --revision N');
      return output(
        await api(path + '/review', {
          method: 'POST',
          json: { decision, revision: Number(flags.revision) },
        }),
      );
    }
    if (!flags.set) throw new Error('Specify --set <json|@file|null>');
    return output(
      await api(path, {
        method: 'PATCH',
        json: {
          automation: parseJson(flags.set),
          revision: flags.revision === undefined ? undefined : Number(flags.revision),
        },
      }),
    );
  }
  if (cmd === 'protection') {
    if (!flags.set) return output({ protected: (await api(base)).protected });
    return output(
      await api(base + '/protection', {
        method: 'PUT',
        json: { protected: parseJson(flags.set) },
      }),
    );
  }
  return output(
    await api(
      base + '/' + cmd,
      cmd === 'integrations' && flags.set ? { method: 'PUT', json: parseJson(flags.set) } : {},
    ),
  );
}
