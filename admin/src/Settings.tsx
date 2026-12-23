import { screenLink, type ReviewLink } from './routes';
import { useItemView } from './useItemView';
import { SettingHistory } from './SettingHistory';
import { useI18n } from './i18n';
import { ExperimentResults } from './ExperimentResults';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, Setting, SettingInput } from './api';
import { useAccess } from './access';
import { SettingForm } from './SettingForm';
import { Icon } from './Icon';
import { Confirm, useAction, useLoad, useRefresh } from './ui';

type Props = {
  app: string;
  dep: string;
  history: boolean;
  link?: Extract<ReviewLink, { kind: 'change' }>;
};
const empty: SettingInput = {
  key: '',
  kind: 'flag',
  value: true,
  fallback: false,
  enabled: true,
  appVersion: '*',
  rollout: 100,
  description: '',
  audience: null,
  owner: null,
  expiresAt: null,
  archived: false,
  experiment: null,
};

const states = ['active', 'disabled', 'archived', 'expired', 'stale'] as const;

type Action = { setting: Setting; name: 'archive' | 'restore' | 'delete' };

function matches(s: Setting, search: string, filter: string) {
  const match = [s.key, s.owner, s.description, s.experiment?.goal]
    .join(' ')
    .toLowerCase()
    .includes(search.trim().toLowerCase());
  if (!match) return false;
  if (filter === 'experiment') return !!s.experiment;
  if (filter === 'dueSoon') return s.lifecycle.dueSoon;
  if (filter === 'stale') return s.lifecycle.stale;
  return !filter || s.lifecycle.status === filter;
}

export default function Settings({ app, dep, link, history }: Props) {
  const { t, fmt, issue } = useI18n();

  const { operate } = useAccess();
  const item = useItemView();
  const settings = useLoad(() => api.settings(app, dep), [app, dep, history]);
  const selected = settings.data?.find((s) => s.key === item.selected);
  const counts = useLoad(() => api.analytics(app, dep, 30), [app, dep], !!selected && !history);
  const policy = useLoad(() => api.settingReview(app, dep), [app, dep]);
  const governed = !!policy.data?.enabled;
  const changes = useLoad(() => api.settingChanges(app, dep, 'pending', ''), [app, dep]);
  const showHistory = (open: boolean) => {
    window.location.hash = screenLink(app, dep, open ? 'setting-history' : 'flags');
  };
  useEffect(() => {
    if (history || !selected) item.close();
  }, [history, selected]);
  const [emergency, setEmergency] = useState<Setting>();
  const [edit, setEdit] = useState<SettingInput>();
  const [action, setAction] = useState<Action>();
  const [experiment, setExperiment] = useState<Setting>();
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const { run, busy } = useAction();
  const reload = useCallback(() => {
    settings.reload();
    counts.reload();
    policy.reload();
    changes.reload();
  }, [settings.reload, counts.reload, policy.reload, changes.reload]);
  useRefresh(
    useCallback(() => {
      if (!edit && !action && !emergency && !document.querySelector('[role=dialog]')) reload();
    }, [edit, action, emergency, reload]),
  );
  const change = async (operation: () => Promise<unknown>) => {
    try {
      const result = await operation();
      if (
        result &&
        typeof result === 'object' &&
        'status' in result &&
        result.status === 'pending'
      )
        showHistory(true);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409)
        throw Error('This setting changed. Check the latest revision before trying again.');
      throw e;
    } finally {
      reload();
    }
  };
  const visible = settings.data?.filter((s) => matches(s, search, filter));
  const clear = () => {
    setFilter('');
    setSearch('');
  };
  const exposures = new Map(
    counts.data?.events
      .filter((e) => e.type === 'exposure')
      .map((e) => [e.subject + ':' + e.variant, e.count]),
  );
  function settingDetails(s: Setting) {
    return (
      <article className="setting" aria-label={s.key} key={s.key}>
        <div className="row setting-title">
          <b className="mono">{s.key}</b>
          <span className={'tag' + (s.lifecycle.status === 'active' ? ' solid' : '')}>
            {t[s.lifecycle.status]}
          </span>
          <span className="muted">
            {s.kind === 'flag' ? t.flag : t.config} · r{s.revision}
          </span>
        </div>
        {operate && policy.data && !policy.error && (
          <div className="row setting-actions">
            <button className="btn primary" onClick={() => setEdit(s)}>
              {t.edit}
            </button>
            {governed && s.enabled && !s.archived && (
              <button className="btn sm" disabled={busy} onClick={() => setEmergency(s)}>
                {t.immediateDisable}
              </button>
            )}
            {!s.archived && (
              <button
                className="btn sm"
                disabled={busy}
                onClick={() =>
                  void run(
                    () =>
                      change(() => api.save(app, dep, { ...s, enabled: !s.enabled }, governed)),
                    governed ? t.submittedChange : t.updated(s.key),
                  )
                }
              >
                {s.enabled ? t.disable : t.enable} {governed && <Icon name="lock" size={12} />}
              </button>
            )}
            <button
              className="btn sm"
              disabled={busy}
              onClick={() => setAction({ name: s.archived ? 'restore' : 'archive', setting: s })}
            >
              {s.archived ? t.restore : t.archive}
            </button>
            <button
              className="btn sm ghost"
              disabled={busy}
              onClick={() => setAction({ name: 'delete', setting: s })}
            >
              {t.delete}
            </button>
          </div>
        )}
        {s.description && <div className="setting-description">{s.description}</div>}
        <small>{t.recentExposures}</small>
        <SettingDetails s={s} exposures={counts.data && !counts.error ? exposures : null} />
        {s.experiment && (
          <button className="setting-goal" onClick={() => setExperiment(s)}>
            {t.experiment} <code>{s.experiment.goal}</code>
            <Icon name="caret" size={14} />
          </button>
        )}
      </article>
    );
  }

  return (
    <>
      <div className="row section settings-heading">
        {selected && !history ? (
          <button className="btn ghost" {...item.backProps}>
            <Icon name="back" />
            {t.flagList}
          </button>
        ) : (
          <h2>{history ? t.historyChanges : t.flagsHeading}</h2>
        )}
        <span className="spacer" />
        {(!history || settings.error || policy.error || changes.error) && (
          <button className="btn ghost" onClick={reload}>
            {t.refresh}
          </button>
        )}
        {!selected && !history && operate && policy.data && !policy.error && (
          <>
            <button
              className="btn"
              onClick={() => setEdit({ ...empty, kind: 'config', value: {}, fallback: null })}
            >
              {t.addConfig}
            </button>
            <button className="btn primary" onClick={() => setEdit(empty)}>
              {t.addFlag}
            </button>
          </>
        )}
      </div>
      <div className="row review-bar">
        {history ? (
          <button className="btn sm" onClick={() => showHistory(false)}>
            <Icon name="back" size={15} />
            {t.currentSettings}
          </button>
        ) : (
          <button className="btn sm" onClick={() => showHistory(true)}>
            <Icon name="history" size={15} />
            {t.historyChanges}
            {!!changes.data?.items.length && (
              <span className="tag solid">
                {changes.data.items.length}
                {changes.data.next ? '+' : ''}
              </span>
            )}
          </button>
        )}
        {governed && (
          <span className="row muted">
            <Icon name="lock" size={14} />
            {t.settingsReview}
          </span>
        )}
      </div>
      {(policy.error || changes.error) && (
        <p role="alert" className="notice">
          {issue(policy.error || changes.error)}
        </p>
      )}
      {history && settings.data && policy.data && !settings.error && !policy.error && (
        <SettingHistory
          link={link}
          app={app}
          dep={dep}
          settings={settings.data}
          governed={governed}
          refresh={reload}
        />
      )}
      {(settings.error || counts.error) && (
        <div className="notice" role="alert">
          {issue(settings.error || counts.error)}
        </div>
      )}
      {!settings.data && !settings.error && <p role="status">{t.loadingSettings}</p>}
      {!history &&
        (settings.data?.length === 0 ? (
          <div className="empty">
            <h3>{t.noSettings(dep)}</h3>
            <p>{t.flagHint}</p>
          </div>
        ) : (
          settings.data && (
            <>
              {!selected && (
                <>
                  <div className="row setting-filters">
                    <input
                      type="search"
                      className="input search"
                      aria-label={t.filterSettings}
                      placeholder={t.searchSettings}
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                    <select
                      className="select compact"
                      aria-label={t.lifecycle}
                      value={filter}
                      onChange={(e) => setFilter(e.target.value)}
                    >
                      <option value="">{t.allSettings}</option>
                      {states.map((id) => (
                        <option key={id} value={id}>
                          {t[id]}
                        </option>
                      ))}
                      <option value="dueSoon">{t.dueSoon}</option>
                      <option value="experiment">{t.experiments}</option>
                    </select>
                  </div>
                  {visible?.length === 0 && (
                    <div className="empty">
                      {t.noMatches}
                      <button className="btn" onClick={clear}>
                        {t.clearFilters}
                      </button>
                    </div>
                  )}
                  {visible?.map((s, index) => {
                    const { status } = s.lifecycle;
                    const id = 'flag-' + index;
                    return (
                      <article className="setting-item" aria-label={s.key} key={s.key}>
                        <div className="setting-row">
                          <span>
                            <button
                              className="row-trigger mono"
                              aria-describedby={
                                id + '-owner ' + id + '-signals ' + id + '-state ' + id + '-share'
                              }
                              {...item.itemProps(s.key)}
                            >
                              {s.key}
                            </button>
                            <small id={id + '-owner'}>
                              {s.kind === 'flag' ? t.flag : t.config} · {s.owner || t.noOwner}
                            </small>
                          </span>
                          <span className="setting-signals" id={id + '-signals'}>
                            {s.lifecycle.dueSoon && (
                              <small className="due-soon">
                                <Icon name="time" size={14} />
                                {t.sevenDays}
                              </small>
                            )}
                            {s.lifecycle.stale && <small>{t.stale}</small>}
                            {s.experiment && <small>{t.experiment}</small>}
                            {s.audience && <small>{t.targeted}</small>}
                          </span>
                          <span
                            id={id + '-state'}
                            className={'tag' + (status === 'active' ? ' solid' : '')}
                          >
                            {t[status]}
                          </span>
                          <span id={id + '-share'}>
                            {servesFallback(s) ? t.fallbackOnly : fmt.percent(s.rollout)}
                          </span>
                          <Icon name="caret" />
                        </div>
                      </article>
                    );
                  })}
                </>
              )}
              {selected && settingDetails(selected)}
            </>
          )
        ))}
      {edit && (
        <SettingForm
          initial={edit}
          governed={governed}
          close={() => setEdit(undefined)}
          save={async (s) => {
            if (!s.revision && settings.data?.some((r) => r.key === s.key))
              throw Error('Key already exists');
            await change(() => api.save(app, dep, s, governed));
            if (!s.revision) clear();
            setEdit(undefined);
          }}
        />
      )}
      {experiment && (
        <ExperimentResults
          app={app}
          dep={dep}
          setting={experiment}
          close={() => setExperiment(undefined)}
        />
      )}
      {emergency && (
        <Confirm
          title={t.immediateDisable + ' · ' + emergency.key}
          body={
            <>
              <p>{t.fallbackWarning}</p>
              <code>{JSON.stringify(emergency.fallback)}</code>
            </>
          }
          confirm={t.immediateDisable}
          onClose={() => setEmergency(undefined)}
          onConfirm={() =>
            run(() => change(() => api.disableSetting(app, dep, emergency)), t.disabled)
          }
        />
      )}
      {action && (
        <Confirm
          title={
            action.name === 'archive'
              ? t.archiveQuestion(action.setting.key)
              : action.name === 'restore'
                ? t.restoreQuestion(action.setting.key)
                : t.deleteName(action.setting.key)
          }
          body={governed ? t.reviewChanges : <ActionNote {...action} />}
          confirm={governed ? t.submitChange : t[action.name]}
          onClose={() => setAction(undefined)}
          onConfirm={() => {
            const { name, setting } = action;
            return run(
              () =>
                change(() =>
                  name === 'delete'
                    ? api.remove(app, dep, setting.key, setting.revision, governed)
                    : api.save(app, dep, { ...setting, archived: name === 'archive' }, governed),
                ),
              governed
                ? t.submittedChange
                : name === 'archive'
                  ? t.archivedName(setting.key)
                  : name === 'restore'
                    ? t.restoredName(setting.key)
                    : t.deleted(setting.key),
            );
          }}
        />
      )}
    </>
  );
}

function servesFallback(s: Setting) {
  return s.archived || s.lifecycle.status === 'expired' || !s.enabled || !s.rollout;
}

function SettingDetails({ s, exposures }: { s: Setting; exposures: Map<string, number> | null }) {
  const { t, fmt } = useI18n();

  const { dueSoon, stale, lastExposureAt } = s.lifecycle;
  const servingFallback = servesFallback(s);
  return (
    <div className="setting-details">
      <div>
        <strong>{s.owner || t.noOwner}</strong>
        <div className="muted">
          {s.expiresAt ? (
            <time dateTime={s.expiresAt}>
              {Date.parse(s.expiresAt) <= Date.now() ? t.expired : t.expires}{' '}
              {fmt.date(s.expiresAt)}
            </time>
          ) : (
            t.noExpiry
          )}
        </div>
        {dueSoon && (
          <strong className="row due-soon">
            <Icon name="time" size={14} />
            {t.sevenDays}
          </strong>
        )}
        {stale && <div>{t.noEdits}</div>}
      </div>
      {(['value', 'fallback'] as const).map((variant) => {
        const count = exposures
          ? (exposures.get(s.key + ':' + variant + '@' + s.revision) ?? 0)
          : null;
        const json = JSON.stringify(s[variant]);
        return (
          <div key={variant}>
            <span className="muted">{variant === 'value' ? t.value : t.fallback}</span>
            {json.length > 32 ? (
              <details className="setting-json">
                <summary>{t.showJson}</summary>
                <code>{json}</code>
              </details>
            ) : (
              <div className="mono">{json}</div>
            )}
            <span>{fmt.exposures(count)}</span>
          </div>
        );
      })}
      <div>
        <strong>
          {servingFallback ? t.fallbackOnly : t.flagRollout(fmt.percent(s.rollout))}
        </strong>
        <div className="muted">
          {t.binary} {s.appVersion}
          {s.audience && <> · {t.targeted}</>}
        </div>
        {lastExposureAt && (
          <div>
            <time title={fmt.date(lastExposureAt)} dateTime={lastExposureAt}>
              {t.lastExposure(fmt.when(lastExposureAt))}
            </time>
          </div>
        )}
      </div>
    </div>
  );
}

function ActionNote({ setting: s, name }: Action) {
  const { t, fmt } = useI18n();

  if (name === 'delete') return <>{t.deleteNote}</>;
  if (name === 'archive') return <>{t.archiveNote}</>;
  if (!s.enabled || !s.rollout || (s.expiresAt && Date.parse(s.expiresAt) <= Date.now()))
    return <>{t.restoreInactive}</>;
  return <>{t.restoreActive(fmt.percent(s.rollout))}</>;
}
