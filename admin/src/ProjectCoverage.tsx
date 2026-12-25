import { api, type Project, type ProjectApp } from './api';
import { useLoad } from './ui';
import { useI18n } from './i18n';
import { releasePath } from './routes';
import './coverage.css';

export default function ProjectCoverage({
  project,
  apps,
}: {
  project: Project;
  apps: ProjectApp[];
}) {
  const { t, fmt, issue } = useI18n();
  const c = t.coverage;
  const { data, error, reload } = useLoad(
    () => api.coverage(project.name),
    [project.id, project.name],
  );
  if (error || (data && data.projectId !== project.id))
    return (
      <p role="alert">
        {error ? issue(error) : t.historyError}{' '}
        <button className="btn sm" onClick={reload}>
          {t.retry}
        </button>
      </p>
    );
  if (!data) return <p role="status">{t.loading}</p>;
  const rows = data.rows.filter((row) =>
    apps.some(
      (a) =>
        a.name === row.app &&
        a.platform === row.platform &&
        a.deployments.some((d) => d.name === row.deployment),
    ),
  );
  return (
    <>
      <div className="coverage-note">
        <span>
          {data.enabled ? c.note : c.disabled} · {fmt.date(data.asOf)}
        </span>
        <button className="btn sm" onClick={reload}>
          {t.refresh}
        </button>
      </div>
      {!rows.length ? (
        <p>{c.empty}</p>
      ) : (
        <table aria-label={c.title}>
          <thead>
            <tr>
              <th>{t.deployment}</th>
              <th>{c.version}</th>
              <th>{c.release}</th>
              <th>{t.status}</th>
              <th>{c.confirmed}</th>
              <th>{c.unknown}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const r = row.release;
              return (
                <tr
                  key={JSON.stringify([
                    row.app,
                    row.deployment,
                    row.runtime,
                    row.appVersion,
                    row.contract,
                  ])}
                >
                  <th scope="row">
                    {row.platform === 'ios' ? 'iOS' : 'Android'} · {row.deployment}
                    <small>{row.app}</small>
                  </th>
                  <td>
                    {row.appVersion}
                    <small>
                      {row.runtime}
                      {row.contract && ' · ' + row.contract}
                    </small>
                  </td>
                  <td>
                    {r ? (
                      <>
                        <a href={releasePath(row.app, row.deployment, r)} title={r.packageHash}>
                          {r.label} · r{r.revision}
                        </a>
                        <small>{fmt.percent(r.rollout)}</small>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td data-state={row.state}>{c[row.state]}</td>
                  <td data-caption={c.confirmed}>
                    {row.confirmed === null
                      ? '—'
                      : fmt.number(row.confirmed) + ' / ' + fmt.number(row.observed!)}
                  </td>
                  <td data-caption={c.unknown}>
                    {row.unconfirmed === null ? '—' : fmt.number(row.unconfirmed)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </>
  );
}
