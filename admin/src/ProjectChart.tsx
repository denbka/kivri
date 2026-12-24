import { useState } from 'react';
import { type ProjectApp } from './api';
import { useI18n } from './i18n';
import { Icon } from './Icon';
import { usePreference } from './WorkspaceBar';
import { platforms } from './ProjectNavigation';

const metrics = ['installs', 'downloads', 'failures'] as const;
type Metric = (typeof metrics)[number];
const icons = { installs: 'phone', downloads: 'download', failures: 'warning' } as const;

function seriesFor(app: ProjectApp, metric: Metric) {
  const values = new Map<string, number>();
  for (const dep of app.deployments) {
    for (const row of dep.series ?? [])
      values.set(row.bucket, (values.get(row.bucket) ?? 0) + row[metric]);
  }
  return {
    platform: app.platform!,
    values,
  };
}

export function ProjectChart({
  apps,
  days,
  asOf,
}: {
  apps: ProjectApp[];
  days: number;
  asOf: string;
}) {
  const { t, fmt, language } = useI18n();
  const [display, setDisplay] = usePreference('deviceChart', 'open');
  const chartOpen = display !== 'closed';
  const [selectedMetric, setMetric] = useState<Metric>();
  const [cursor, setCursor] = useState<string>();
  const [hover, setHover] = useState<number>();
  const deps = apps.flatMap((a) => a.deployments);
  const total = (key: Metric) => deps.reduce((sum, d) => sum + d[key], 0);
  const live = deps.some((d) => d.active.length && !d.stopped && !d.held);
  const seen = deps.some((d) => d.devices > 0);
  if (!metrics.some(total))
    return (
      <div className="empty-chart">
        <b>{live ? t.connectOpen : seen ? t.connectSeen : t.projectNoReports}</b>
        <p>{live ? t.connectReopen : t.projectReportHelp}</p>
      </div>
    );
  const metric = selectedMetric ?? metrics.find(total) ?? 'installs';
  const series = apps.map((a) => seriesFor(a, metric));
  const hourly = days === 1;
  const step = hourly ? 3600000 : 86400000;
  const end = Math.floor(Date.parse(asOf) / step);
  const count = hourly ? 24 : days;
  const label = new Intl.DateTimeFormat(language, {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    ...(hourly ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : {}),
  });
  const points = Array.from({ length: count + 1 }, (_, i) => {
    const date = new Date((end - count + i) * step);
    const bucket = date.toISOString().slice(0, hourly ? 13 : 10);
    const values = series.map((item) => item.values.get(bucket) ?? 0);
    return { bucket, date: label.format(date), values };
  });
  const max = Math.max(1, ...points.flatMap((p) => p.values));
  const selected = points.findIndex((p) => p.bucket === cursor);
  const position = selected < 0 ? count : selected;
  const index = Math.min(count, hover ?? position);
  const point = points[index];
  const description = (i: number) =>
    [
      points[i].date + ' UTC',
      ...series.map((s, j) => platforms[s.platform] + ' ' + fmt.number(points[i].values[j])),
    ].join(', ');
  const hasSeries = deps.every((d) => d.series !== undefined);
  return (
    <div className="project-chart">
      <div className="chart-metrics">
        {metrics.map((key) => (
          <button
            key={key}
            aria-pressed={metric === key}
            onClick={() => {
              setMetric(key);
              if (!chartOpen) setDisplay('open');
            }}
          >
            <span className="metric-name">
              <Icon name={icons[key]} size={16} />
              {t[key]}
            </span>
            <span className="metric-panel">
              <b>{fmt.number(total(key))}</b>
              {apps.length > 1 && (
                <span className="metric-split">
                  {apps.map((app) => (
                    <span key={app.id}>
                      <i className={app.platform!} />
                      {platforms[app.platform!]}
                      <strong>
                        {fmt.number(app.deployments.reduce((n, d) => n + d[key], 0))}
                      </strong>
                    </span>
                  ))}
                </span>
              )}
            </span>
          </button>
        ))}
      </div>
      {hasSeries && (
        <>
          <div className="chart-legend">
            <button
              type="button"
              className="trend-toggle"
              aria-expanded={chartOpen}
              aria-label={t[metric] + ' · ' + t.reportTrend}
              onClick={() => setDisplay(chartOpen ? 'closed' : 'open')}
            >
              <Icon name="analytics" size={16} />
              {t[metric]} <Icon name="down" size={14} />
            </button>
            <span className="spacer" />
            {chartOpen && (
              <span className="chart-selection">
                {point.date} UTC
                {series.map((item, j) => (
                  <span key={item.platform}>
                    <i className={item.platform} />
                    {platforms[item.platform]} <strong>{fmt.number(point.values[j])}</strong>
                  </span>
                ))}
              </span>
            )}
          </div>
          {chartOpen && (
            <div className="trend-chart">
              <div
                className="chart-plot"
                onPointerLeave={() => setHover(undefined)}
                role="group"
                aria-label={t[metric]}
              >
                {points.map((p, i) => (
                  <button
                    key={p.bucket}
                    className={'chart-point' + (i === index ? ' selected' : '')}
                    aria-label={description(i)}
                    tabIndex={i === position ? 0 : -1}
                    onPointerEnter={() => setHover(i)}
                    onClick={() => setCursor(p.bucket)}
                    onFocus={() => {
                      setHover(undefined);
                      setCursor(p.bucket);
                    }}
                    onKeyDown={(e) => {
                      const next = (
                        { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: count } as Record<
                          string,
                          number
                        >
                      )[e.key];
                      if (next === undefined) return;
                      e.preventDefault();
                      const target =
                        e.currentTarget.parentElement?.children[
                          Math.max(0, Math.min(next, count))
                        ];
                      if (target instanceof HTMLElement) target.focus();
                    }}
                  >
                    {series.map((item, j) => (
                      <i
                        key={item.platform}
                        className={item.platform}
                        style={{
                          height: (100 * p.values[j]) / max + '%',
                          minHeight: p.values[j] ? 2 : 0,
                        }}
                      />
                    ))}
                  </button>
                ))}
              </div>
              <div className="chart-axis" aria-hidden="true">
                <span>{points[0].date}</span>
                <span>{points[Math.floor(count / 2)].date}</span>
                <span>{points[count].date}</span>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
