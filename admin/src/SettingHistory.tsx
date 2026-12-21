import { changeLink, type ReviewLink } from './routes';
import { useState } from 'react';
import { useAccess } from './access';
import { api, type Setting } from './api';
import type { Change, Decision } from './delivery';
import { useI18n } from './i18n';
import { Confirm, Copy, Modal, useAction, useLoad, useRefresh } from './ui';

type Target = { app: string; dep: string };
type Props = Target & {
  link?: Extract<ReviewLink, { kind: 'change' }>;
  settings: Setting[];
  governed: boolean;
  refresh: () => void;
};

export function SettingReviewPolicy({ app, dep }: Target) {
  const { t, issue } = useI18n();
  const { admin } = useAccess();
  const policy = useLoad(() => api.settingReview(app, dep), [app, dep]);
  const [toggle, setToggle] = useState(false);
  const { run } = useAction();
  const enabled = policy.data?.enabled;
  const action = enabled ? t.removeProtection : t.requireApproval;
  return (
    <section>
      <h3>{t.settingsReview}</h3>
      {policy.error && (
        <div role="alert" className="notice">
          {issue(policy.error)}{' '}
          <button className="btn sm" onClick={policy.reload}>
            {t.retry}
          </button>
        </div>
      )}
      {policy.data && (
        <>
          <p>{enabled ? t.reviewChanges : t.unprotectedSettings}</p>
          {policy.data.locked ? (
            <span className="tag">{t.reviewLocked}</span>
          ) : (
            admin && (
              <button className="btn" onClick={() => setToggle(true)}>
                {action}
              </button>
            )
          )}
          {toggle && (
            <Confirm
              title={t.settingsReview}
              typed={enabled ? dep : undefined}
              confirm={action}
              body={enabled ? t.reviewOffWarning : t.reviewOnWarning}
              onClose={() => setToggle(false)}
              onConfirm={() =>
                run(async () => {
                  policy.setData(await api.setSettingReview(app, dep, !enabled));
                  return true;
                }, t.protectionUpdated)
              }
            />
          )}
        </>
      )}
    </section>
  );
}

const statuses = {
  pending: 'pending',
  approved: 'statusApplied',
  disabled: 'disabled',
  superseded: 'statusObsolete',
  rejected: 'rejected',
} as const;

export function SettingHistory(props: Props) {
  const { app, dep } = props;
  const { t, fmt, issue } = useI18n();
  const [filter, setFilter] = useState('');
  const [key, setKey] = useState('');
  const [draft, setDraft] = useState('');
  const [pages, setPages] = useState<string[]>([]);
  const before = pages.at(-1);
  const history = useLoad(
    () => api.settingChanges(app, dep, filter, key, before),
    [app, dep, filter, key, before],
  );
  const [selected, select] = useState<Change>();
  const { link } = props;
  const requested = useLoad(
    () => (link ? api.settingChange(app, dep, link.id) : Promise.resolve(null)),
    [app, dep, link?.id],
  );
  const item = selected ?? (link && requested.data);

  const next = history.data?.next;
  useRefresh(history.reload);

  const reset = () => {
    history.setData(null);
    setPages([]);
    history.reload();
  };

  return (
    <div className="change-log">
      {link && requested.error && (
        <div role="alert" className="notice">
          {t.reviewUnavailable}
        </div>
      )}
      {link && !requested.data && !requested.error && <p role="status">{t.loading}</p>}
      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault();
          setKey(draft.trim());
          reset();
        }}
      >
        <select
          className="select compact"
          value={filter}
          aria-label={t.status}
          onChange={(event) => {
            setFilter(event.target.value);
            reset();
          }}
        >
          <option value="">{t.allChanges}</option>
          {Object.entries(statuses).map(([id, name]) => (
            <option key={id} value={id}>
              {t[name]}
            </option>
          ))}
        </select>
        <input
          type="search"
          className="input search"
          aria-label={t.searchByKey}
          placeholder={t.searchByKey}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button className="btn">{t.refresh}</button>
        <span className="spacer" />
        <button
          className="btn sm"
          type="button"
          disabled={!before}
          onClick={() => {
            history.setData(null);
            setPages(pages.slice(0, -1));
          }}
        >
          {t.newer}
        </button>
        <button
          className="btn sm"
          type="button"
          disabled={!next}
          onClick={() => {
            if (next) {
              history.setData(null);
              setPages([...pages, next]);
            }
          }}
        >
          {t.older}
        </button>
      </form>
      {history.error && (
        <p role="alert" className="notice">
          {issue(history.error)}
        </p>
      )}
      {!history.data && !history.error && <p role="status">{t.loadingSettings}</p>}
      {history.data?.items.length === 0 && <div className="empty">{t.noChanges}</div>}
      {history.data?.items.map((change) => (
        <article key={change.id} className="change-entry">
          <div>
            <b className="mono">{change.key}</b> <span className="muted">r{change.revision}</span>
            <div className="muted">
              {fmt.date(change.createdAt)} · {change.author}
            </div>
          </div>
          <span className={'tag' + (change.status === 'pending' ? ' solid' : '')}>
            {t[statuses[change.status]]}
          </span>
          <button className="btn sm" onClick={() => select(change)}>
            {t.compareChange}
          </button>
        </article>
      ))}
      {item && (
        <ReviewDialog
          {...props}
          item={item}
          close={() => {
            select(undefined);
            link?.dismiss();
          }}
          refresh={() => {
            props.refresh();
            history.reload();
          }}
        />
      )}
    </div>
  );
}

function ReviewDialog({
  app,
  dep,
  settings,
  governed,
  refresh,
  item,
  close,
}: Props & { item: Change; close: () => void }) {
  const { t, fmt } = useI18n();
  const { review, operate, me } = useAccess();
  const { busy, run } = useAction();
  const [restore, setRestore] = useState<'before' | 'after'>();
  const current = settings.find((s) => s.key === item.key);
  const pending = item.status === 'pending';
  const self = item.author === me.id;
  const canRestore = operate && (item.status === 'approved' || item.status === 'disabled');
  const decide = (decision: Decision) =>
    run(
      async () => {
        await api.reviewSetting(app, dep, item, decision);
        close();
        refresh();
      },
      decision === 'approve' ? t.statusApplied : t.rejected,
    );

  if (restore)
    return (
      <Confirm
        title={t.restoreQuestion(item.key)}
        confirm={governed ? t.submitChange : t.restore}
        body={
          <>
            <p>{t.restoreStart}</p>
            <Diff before={current ?? null} after={item[restore]} />
          </>
        }
        onClose={() => setRestore(undefined)}
        onConfirm={() =>
          run(
            async () => {
              await api.restoreSetting(app, dep, item, restore, current?.revision ?? 0, governed);
              close();
              refresh();
            },
            governed ? t.submittedChange : t.statusApplied,
          )
        }
      />
    );

  return (
    <Modal title={item.key + ' · r' + item.revision} onClose={close} locked={busy}>
      <div className="row review-link">
        <span className="mono">
          {app} / {dep}
        </span>
        <Copy label={t.copyReviewLink} text={changeLink(app, dep, item.id)} />
      </div>
      <p>
        {t[statuses[item.status]]} · {fmt.date(item.createdAt)}
      </p>
      <p className="mono">
        {t.actor} · {item.author}
      </p>
      {item.reviewer && (
        <p className="mono">
          {t.reviewedBy} · {item.reviewer}
        </p>
      )}
      <Diff before={item.before} after={item.after} />
      {pending && review && self && <p>{t.reviewOwn}</p>}
      <div className="actions">
        {canRestore && (
          <>
            <button
              className="btn"
              disabled={!current && !item.before}
              onClick={() => setRestore('before')}
            >
              {t.restorePrior}
            </button>
            <button
              className="btn"
              disabled={!current && !item.after}
              onClick={() => setRestore('after')}
            >
              {t.restoreNext}
            </button>
          </>
        )}
        {pending && review && !self && (
          <>
            <button className="btn" disabled={busy} onClick={() => void decide('reject')}>
              {t.reject}
            </button>
            <button
              className="btn primary"
              disabled={busy}
              onClick={() => void decide('approve')}
            >
              {t.approve(item.key)}
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}

function Diff({ before, after }: Pick<Change, 'before' | 'after'>) {
  const { t } = useI18n();
  const labels = {
    kind: t.kindLabel,
    enabled: t.enabledLabel,
    value: t.value,
    fallback: t.fallback,
    rollout: t.rollout,
    appVersion: t.binary,
    description: t.description,
    audience: t.audience,
    owner: t.owner,
    expiresAt: t.expires,
    archived: t.archived,
    experiment: t.experiment,
  };
  const [expanded, setExpanded] = useState(false);
  const fields = (Object.keys(labels) as (keyof typeof labels)[]).map((field) => {
    const a = before ? JSON.stringify(before[field], null, 2) : t.absent;
    const b = after ? JSON.stringify(after[field], null, 2) : t.absent;
    return { field, a, b, changed: a !== b };
  });

  // Even when only targeting changes, reviewers need to see what each group receives.
  const relevant = fields.filter(
    ({ field, changed }) => changed || field === 'value' || field === 'fallback',
  );
  const compact = relevant.length < fields.length && fields.some((row) => row.changed);
  const visible = compact && !expanded ? relevant : fields;

  return (
    <>
      <div className="change-diff">
        <div>
          <span>{t.fieldName}</span>
          <b>{t.beforeChange}</b>
          <b>{t.afterChange}</b>
        </div>
        {visible.map(({ field, a, b, changed }) => (
          <div key={field} className={changed ? 'changed' : 'muted'}>
            <span>{labels[field]}</span>
            <code>{a}</code>
            <code>{b}</code>
          </div>
        ))}
      </div>
      {compact && (
        <button
          className="btn sm more-fields"
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? t.showKeyChanges : t.showAllFields}
        </button>
      )}
    </>
  );
}
