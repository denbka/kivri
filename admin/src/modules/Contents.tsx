import { useState } from 'react';
import { useI18n } from '../i18n';
import { api, type Release } from '../api';
import { type Composition, type ModuleMetric, type Decision } from '../delivery';
import { useAccess } from '../access';
import { useAction } from '../ui';
import { Icon } from '../Icon';

export const endorsed = (c: Composition) =>
  c.requiredTeams.every((team) => c.approvals.some((entry) => entry.team === team));

export function Contents({ graph: c }: { graph: Composition }) {
  const { t } = useI18n();
  const removed = c.changed.filter(
    (name) => name !== 'host' && !c.modules.some((item) => item.name === name),
  );
  return (
    <section className="contents">
      <h3>{t.composition}</h3>
      <p>
        {c.mode === 'bundle' ? t.bundleMode : t.splitMode} · {t.hostContract} {c.contract} ·{' '}
        {t.modulePolicy} r{c.policyRevision}
      </p>
      {c.previous && (
        <p>
          {t.approvedBase} · <b>{c.previous.label}</b>
        </p>
      )}
      <p>
        {c.changed.length ? t.changedModules + ' · ' + c.changed.join(', ') : t.renewSignature}
      </p>
      {c.modules.map((item) => {
        const before = c.previous?.modules.find((old) => old.name === item.name);
        const changed = c.changed.includes(item.name);
        const from = before?.version ?? t.builtIn;
        return (
          <details key={item.name} className="module-inspect">
            <summary>
              <b>{item.name}</b> {changed && c.previous && <>{from} → </>}
              <strong>{item.version}</strong> ·{' '}
              {before && before.team !== item.team && <>{before.team} → </>}
              {item.team}
            </summary>
            {before && (
              <p className="mono">
                {c.previous!.label} · SHA-256 · {before.hash}
              </p>
            )}
            <p className="mono">
              {item.version} · SHA-256 · {item.hash}
            </p>
            <p>
              {t.submittedBy} · {item.publisher}
            </p>
            <p>
              {t.requirements} ·{' '}
              {Object.entries(item.requires)
                .map(([name, value]) => name + ' ' + value)
                .join(', ')}
            </p>
          </details>
        );
      })}
      {removed.map((name) => {
        const before = c.previous?.modules.find((item) => item.name === name);
        return (
          <p key={name}>
            <b>{name}</b> {before?.version} → {t.builtIn}
            {before && ' · ' + before.team}
          </p>
        );
      })}
      <details className="module-inspect">
        <summary>
          {t.hostHash} ·{' '}
          {c.previous && c.previous.hostTeam !== c.hostTeam && <>{c.previous.hostTeam} → </>}
          {c.hostTeam}
        </summary>
        {c.previous && c.previous.hostHash !== c.hostHash && (
          <p className="mono">
            {c.previous.label} · {c.previous.hostHash}
          </p>
        )}
        <p className="mono">{c.hostHash}</p>
      </details>
      <details className="module-inspect">
        <summary>{t.modulePolicy} · SHA-256</summary>
        {c.previous && c.previous.policyHash !== c.policyHash && (
          <p className="mono">
            {c.previous.label} · {c.previous.policyHash}
          </p>
        )}
        <p className="mono">{c.policyHash}</p>
      </details>
      <div className="row module-approvals">
        <b>{t.ownerChecks}</b>
        {c.requiredTeams.map((team) => {
          if (c.rejectedTeam === team)
            return (
              <span key={team} className="tag">
                {t.ownerRejected} · {team}
              </span>
            );
          const entry = c.approvals.find((a) => a.team === team);
          return (
            <span key={team} className={'tag' + (entry ? ' solid' : '')} title={entry?.actor}>
              <Icon name={entry ? 'check' : 'time'} size={13} />
              {team}
            </span>
          );
        })}
      </div>
      {c.approvals.map((a) => (
        <div key={a.team} className="mono muted">
          {a.team} · {a.actor}
        </div>
      ))}
    </section>
  );
}

export function OwnerReview({
  app,
  dep,
  release: r,
  done,
}: {
  app: string;
  dep: string;
  release: Release;
  done: () => void;
}) {
  const { t } = useI18n();
  const { owns, me } = useAccess();
  const [checked, check] = useState(false);
  const { busy, run } = useAction();
  const graph = r.composition;
  if (!graph || r.approval !== 'pending' || endorsed(graph)) return null;
  const mine = graph.requiredTeams.filter(
    (team) => owns(team) && !graph.approvals.some((a) => a.team === team),
  );
  const self =
    [r.requestedBy, r.submittedBy].includes(me.id) ||
    graph.approvals.some((a) => a.actor === me.id) ||
    graph.modules.some((item) => item.publisher === me.id && graph.changed.includes(item.name));

  if (!mine.length || self) return <p className="muted">{t.ownerWait}</p>;

  const vote = (team: string, decision: Decision) =>
    run(
      async () => {
        await api.ownerReview(app, dep, r.runtime!, r, team, decision);
        done();
      },
      decision === 'approve' ? t.ownerDone : t.ownerRejected,
    );
  return (
    <div className="owner-review">
      <label className="check">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => check(event.target.checked)}
        />
        {t.ownerConfirm}
      </label>
      {mine.map((team) => (
        <div key={team} className="actions">
          <button
            className="btn"
            disabled={!checked || busy}
            onClick={() => void vote(team, 'reject')}
          >
            {t.rejectTeam} · {team}
          </button>
          <button
            className="btn primary"
            disabled={!checked || busy}
            onClick={() => void vote(team, 'approve')}
          >
            {t.approveTeam} · {team}
          </button>
        </div>
      ))}
    </div>
  );
}

export function ModuleReport({ rows }: { rows: ModuleMetric[] }) {
  const { t, fmt } = useI18n();
  if (!rows.length) return null;
  return (
    <section>
      <h3>{t.moduleHealth}</h3>
      <div className="scroll" tabIndex={0} role="region" aria-label={t.moduleHealth}>
        <table className="table">
          <thead>
            <tr>
              <th>{t.moduleId}</th>
              <th>{t.versionLabel}</th>
              <th>{t.runtime}</th>
              <th>{t.loads}</th>
              <th>{t.devices}</th>
              <th>{t.moduleErrors}</th>
              <th>{t.affected}</th>
            </tr>
          </thead>
          <tbody>
            {[...rows]
              .sort(
                (a, b) =>
                  Number(b.label.slice(1)) - Number(a.label.slice(1)) ||
                  a.name.localeCompare(b.name),
              )
              .map((m) => (
                <tr key={m.label + '/' + m.name}>
                  <td>
                    <b>{m.name}</b>
                    <div className="muted">{m.team}</div>
                  </td>
                  <td>
                    {m.version}
                    <div className="muted">{m.label}</div>
                  </td>
                  <td className="mono">{m.runtime}</td>
                  <td>{fmt.number(m.loads)}</td>
                  <td>{fmt.number(m.loadedDevices)}</td>
                  <td>
                    {m.errors ? <span className="tag solid">{fmt.number(m.errors)}</span> : '0'}
                  </td>
                  <td>{fmt.number(m.affectedDevices)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
